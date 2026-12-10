const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {generateKeyPairSync}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {join}=require('node:path');

const root=join(__dirname,'../..');

test('Netlify v2 identity keeps Firebase SDK imports visible to dependency tracing',()=>{
  // V2 packaging omitted SDK subpaths loaded indirectly via the v1 CJS fallback.
  // Guard the v2 entrypoint without coupling builds to a private Netlify packager version.
  const src=readFileSync(join(root,'netlify/functions/analytics-identity.mjs'),'utf8');
  assert.match(src,/import\('firebase-admin\/app'\)/);
  assert.match(src,/import\('firebase-admin\/firestore'\)/);
  assert.doesNotMatch(src,/firebase-admin\/auth|analytics-service/);
  assert.match(src,/await dependencies\(\)/);
});

test('production-shaped v2 identity initializes the real SDK but denies unconsented collection',()=>{
  const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});
  const {status,error}=spawnSync(process.execPath,['--no-experimental-require-module','--input-type=module','-e',`
    import assert from 'node:assert/strict';
    import identity from './netlify/functions/analytics-identity.mjs';
    assert.equal(process.features.require_module,false);
    const preview=await identity(new Request('https://deploy-preview-35--stillunemployed.netlify.app/.netlify/functions/analytics-identity',{
      method:'POST',headers:{Origin:'https://deploy-preview-35--stillunemployed.netlify.app','Content-Type':'application/json'},
      body:JSON.stringify({analytics:true})
    }),{deploy:{context:'deploy-preview',published:false}});
    assert.equal(preview.status,200);
    assert.deepEqual(await preview.json(),{excluded:true});
    assert.equal(preview.headers.has('Set-Cookie'),false);
    const response=await identity(new Request('https://stillunemployed.com/.netlify/functions/analytics-identity',{
      method:'POST',headers:{Origin:'https://stillunemployed.com','Content-Type':'application/json'},
      body:JSON.stringify({analytics:false})
    }),{deploy:{context:'production',published:true}});
    assert.equal(response.status,403);
    assert.deepEqual(await response.json(),{error:'Analytics consent required'});
    assert.equal(response.headers.has('Set-Cookie'),false);
  `],{
    cwd:root,timeout:15000,
    env:{SU_ANALYTICS_ENABLED:'true',SU_ANALYTICS_SECRET:'fixture-only',SU_ALLOWED_ORIGINS:'https://stillunemployed.com',
      SU_FIREBASE_SERVICE_ACCOUNT:JSON.stringify({project_id:'stillunemployed-17de9',client_email:'fixture@example.invalid',private_key:privateKey})}
  });
  assert.ifError(error);
  assert.equal(status,0,'isolated Firebase fixture failed the no-consent gate');
});

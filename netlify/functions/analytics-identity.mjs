import Core from './lib/analytics-core.cjs';
import Identity from './lib/analytics-identity.cjs';

async function identityDependencies(env = process.env) {
  const unavailable = (message) => Object.assign(new Error(message), {status:503});
  if (env.SU_ANALYTICS_ENABLED !== 'true' || !env.SU_FIREBASE_SERVICE_ACCOUNT || !env.SU_ANALYTICS_SECRET) {
    throw unavailable('Analytics is not configured');
  }
  let credential;
  try { credential = JSON.parse(env.SU_FIREBASE_SERVICE_ACCOUNT); } catch {
    throw unavailable('Analytics is not configured');
  }
  if (credential?.project_id !== 'stillunemployed-17de9') throw unavailable('Analytics project mismatch');
  // Literal lazy imports are visible to Netlify's dependency tracer. The
  // signed-out endpoint only needs Firestore; do not pull Auth and its JWT
  // dependencies into its runtime, or initialize the SDK on excluded deploys.
  const [{initializeApp, getApps, cert}, {getFirestore}] = await Promise.all([
    import('firebase-admin/app'),
    import('firebase-admin/firestore'),
  ]);
  const app = getApps().find(candidate => candidate.name === 'su-analytics') ||
    initializeApp({credential:cert(credential)}, 'su-analytics');
  return {db:getFirestore(app), env, now:()=>Date.now()};
}

export function createIdentityHandler(dependencies = identityDependencies) {
  return async (request, context) => {
    const headers = new Headers({'Content-Type':'application/json','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Vary':'Origin, Cookie'});
    const reply = (status, body) => new Response(JSON.stringify(body), {status, headers});
    if (request.method !== 'POST') return reply(405, {error:'Method not allowed'});
    const origin = request.headers.get('origin') || '';
    // The build variable CONTEXT is not a Functions runtime variable. Check
    // Netlify's request context instead, failing closed on previews and unknowns.
    if (context?.deploy?.context !== 'production' || context.deploy.published !== true ||
        !/^https:\/\/(www\.)?stillunemployed\.com$/.test(origin)) return reply(200, {excluded:true});
    try {
      const d = await dependencies();
      const adapted = {httpMethod:request.method, headers:Object.fromEntries(request.headers)};
      // Only trust the platform-supplied connection information, not caller headers.
      delete adapted.headers['x-nf-client-connection-ip'];
      if (context.ip) adapted.headers['x-nf-client-connection-ip'] = context.ip;
      Core.authorizeOrigin(adapted, d.env);
      const raw = await request.text();
      if (Buffer.byteLength(raw) > 256) return reply(413, {error:'Request too large'});
      let input;
      try { input = JSON.parse(raw); } catch { return reply(400, {error:'Invalid request'}); }
      if (input?.analytics !== true) return reply(403, {error:'Analytics consent required'});
      const result = await Identity.issue(adapted, d);
      if (result.cookie) headers.set('Set-Cookie', result.cookie);
      return reply(200, {ready:result.ready});
    } catch (error) {
      return reply(error.status || 503, {error:error.status ? error.message : 'Measurement identity unavailable'});
    }
  };
}

export default createIdentityHandler();

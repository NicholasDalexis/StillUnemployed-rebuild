import * as app from 'firebase-admin/app';
import * as auth from 'firebase-admin/auth';
import * as firestore from 'firebase-admin/firestore';
import Service from './lib/analytics-service.cjs';
import Core from './lib/analytics-core.cjs';
import Identity from './lib/analytics-identity.cjs';

export function createIdentityHandler(dependencies = () => Service.dependencies(process.env, {app, auth, firestore})) {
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
      const d = dependencies();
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

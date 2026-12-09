/* Consent-aware first-party product measurement. Public metadata only. */
(function(){
  'use strict';
  var queue=[],pending=[],catalog={},catalogGeneration=0,profile={},generation=0,authEpoch=0,flushBusy=false;
  var visitor=null,session=null,sessionAt=0,seen={},outbound=null,lastActivity=Date.now(),activeAt=Date.now(),activeSeconds=0;
  var ENDPOINT='/.netlify/functions/analytics-events',PROFILE='/.netlify/functions/analytics-profile';
  var anonymousReady=false,anonymousPending=null,acquisition=null;
  function sourceContext(){
    if(acquisition)return acquisition;
    var out={source:'direct'},p=new URLSearchParams(location.search||''),source=p.get('utm_source');
    if(source==='claude'&&p.get('utm_medium')==='community_spotlight'&&p.get('utm_campaign')==='claude_community_spotlight'){
      out={source:'claude',medium:'community_spotlight',campaign:'claude_community_spotlight'};
    }
    else if(['linkedin','instagram','threads','jobhuntrecipe'].indexOf(source)>=0){out.source=source;var campaign=p.get('utm_campaign');if(/^(su_daily_jobs|su_internship_friday)_\d{8}$/.test(campaign||''))out.campaign=campaign;
      if(source==='linkedin'&&campaign==='early_career_daily_jobs'){out.campaign=campaign;var post=p.get('utm_id'),slot=p.get('utm_content');if(/^\d{8}_[a-z][a-z0-9_-]{0,31}$/.test(post||'')&&/^(board_footer|job_[1-5]_[a-f0-9]{8,64})$/.test(slot||'')){out.post=post;out.linkSlot=slot;}}
    }
    else {try{var host=new URL(document.referrer||'').hostname;if(/(^|\.)linkedin\.com$/.test(host))out.source='linkedin';else if(/(^|\.)instagram\.com$/.test(host))out.source='instagram';else if(host&&!/^(www\.)?stillunemployed\.com$/.test(host))out.source='referral';}catch(_){}}
    if(window.SUDailyLinks){var tagged=window.SUDailyLinks.context(p);if(tagged.source)out=tagged;}
    try{var prior=JSON.parse(sessionStorage.getItem('su_analytics_source')||'null');if(out.source==='direct'&&prior&&Date.now()-prior.at<1800000)out=prior.context;sessionStorage.setItem('su_analytics_source',JSON.stringify({at:Date.now(),context:out}));}catch(_){}
    acquisition=out;return out;
  }
  async function ensureAnonymous(){
    if(signedIn()||anonymousReady)return true;
    if(!choices().analytics||!consentEnabled())return false;
    if(!anonymousPending)anonymousPending=fetch('/.netlify/functions/analytics-identity',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({analytics:true})}).then(async function(r){anonymousReady=r.ok&&(await r.json()).ready===true;return anonymousReady;}).catch(function(){return false;}).finally(function(){anonymousPending=null;});
    return anonymousPending;
  }
  // Count decisions and recoveries without attaching job data or private errors.
  // Opening Google's selector never confirms that a source was selected there.
  var COUNT_ONLY_EVENTS=['preference_save','preference_clear','preference_skip','feedback_not_fit',
    'preferred_source_click','feedback_open','feedback_dismiss','feedback_unavailable',
    'feed_ready','feed_load_error','feed_retry','feed_refresh','search_empty',
    'signin_start','signin_cancel','signin_error','signout_complete','signout_error','sync_error','sync_retry','sync_recovered',
    'preference_open','preference_error','newsletter_dismiss','bookmark_open','view_restored','render_error','share_invalid','share_missing','filters_open','preference_major_saved','preference_industry_saved','preference_location_saved','preference_info_saved'];
  function stored(k){try{return localStorage.getItem(k);}catch(e){return null;}}
  function put(k,v){try{if(v===null)localStorage.removeItem(k);else localStorage.setItem(k,v);}catch(e){}}
  function choices(){return {analytics:stored('su_consent_v3')==='granted'&&!navigator.globalPrivacyControl,personalization:stored('su_personalization_v1')==='granted'};}
  function excluded(){return !!(location.hostname&&!/^(www\.)?stillunemployed\.com$/.test(location.hostname))||stored('su_admin')==='1'||!!(window.SUAuth&&window.SUAuth.measurementExcluded&&window.SUAuth.measurementExcluded());}
  function identityReady(){
    // Module initialization can follow this deferred script. Do not count an
    // unresolved account as anonymous while Firebase is still loading.
    if(!window.SUAuth&&location.hostname&&document.querySelector&&document.querySelector('script[src^="js/auth.js"]'))return false;
    return !window.SUAuth||!window.SUAuth.measurementReady||window.SUAuth.measurementReady();
  }
  function signedIn(){return !!(window.SUAuth&&window.SUAuth.signedIn());}
  function randomId(){if(!window.crypto||!window.crypto.getRandomValues)return null;var a=new Uint8Array(16);window.crypto.getRandomValues(a);return Array.from(a).map(function(x){return x.toString(16).padStart(2,'0');}).join('');}
  function page(){var p=location.pathname;if(/^\/jobs\/daily(?:\/|$)/.test(p)||p==='/daily-jobs.html')return 'daily';return /^\/internships/.test(p)?'internships':/^\/(jobs|j\/)/.test(p)?'board':/tracker/.test(p)?'tracker':/privacy/.test(p)?'privacy':/terms/.test(p)?'terms':/suggest/.test(p)?'suggest':p==='/'||/index/.test(p)?'home':'other';}
  function identifiers(){if(!session){try{var prior=JSON.parse(sessionStorage.getItem('su_analytics_session')||'null');if(prior&&Date.now()-prior.at<1800000){session=prior.id;sessionAt=prior.at;}}catch(e){}}if(!visitor){visitor=stored('su_analytics_visitor')||randomId();if(visitor&&choices().analytics)put('su_analytics_visitor',visitor);}if(!session||Date.now()-sessionAt>1800000){session=randomId();}sessionAt=Date.now();try{sessionStorage.setItem('su_analytics_session',JSON.stringify({id:session,at:sessionAt}));}catch(e){}return !!visitor&&!!session;}
  function consentEnabled(){var c=choices();return identityReady()&&!excluded()&&(c.analytics||(c.personalization&&signedIn()));}
  function emit(name,params){
    var countOnly=COUNT_ONLY_EVENTS.indexOf(name)>=0;
    if(countOnly&&!choices().analytics)return;
    if(!consentEnabled()||!identifiers())return;
    var c=choices();if(!c.analytics && !({job_open:1,job_save:1,apply_click:1,application_reported:1})[name])return;
    var e={id:randomId(),name:name,page:page(),occurredAt:Date.now()};
    // Explicit keys only. Never copy strings from DOM labels, forms or URLs.
    if(!countOnly){Object.assign(e,sourceContext());['jobId','theme','filter','status','seconds','capped','vote','outboundId','placement','cta','revision','newsletterReceipt','adviceId','selectionDate','selectionKind','selectionRank'].forEach(function(k){if(params&&params[k]!==undefined)e[k]=params[k];});}
    if(!countOnly&&window.SUDaily&&/^(?:page_view|job_|tldr_open|apply_click|application_reported|outbound_)/.test(name))Object.assign(e,window.SUDaily.context);
    queue.push(e);if(queue.length>120)queue.shift();
    if(queue.length>=20)flush();
  }
  async function flush(){
    if(flushBusy||!queue.length||!consentEnabled())return;
    flushBusy=true;var epoch=authEpoch,batch=queue.splice(0,30),c=choices(),auth=signedIn(),headers={'Content-Type':'application/json'};
    try{
      if(auth)headers.Authorization='Bearer '+await window.SUAuth.getToken();
      else if(!await ensureAnonymous())throw new Error('identity');
      if(epoch!==authEpoch||!consentEnabled())return;
      var response=await fetch(ENDPOINT,{method:'POST',headers:headers,body:JSON.stringify({events:batch,session:session,visitor:visitor,consent:{analytics:c.analytics,personalization:c.personalization&&auth}}),keepalive:true,credentials:'same-origin'});
      if(!response.ok){
        if(!auth&&response.status===401){anonymousReady=false;throw new Error('identity');}
        if(response.status===429 || response.status>=500)throw new Error('delivery');
        if(epoch===authEpoch)window.dispatchEvent(new CustomEvent('su:analytics-status',{detail:{state:'discarded',status:response.status}}));
        return;
      }
      if(epoch===authEpoch)window.dispatchEvent(new CustomEvent('su:analytics-status',{detail:{state:'delivered'}}));
    }catch(e){if(epoch===authEpoch&&consentEnabled())queue=batch.concat(queue).slice(0,120);}
    finally{flushBusy=false;}
  }
  function keyFor(link){return window.SUJobIdentity ? window.SUJobIdentity.keys(link)[0]||link : link;}
  async function registerJobs(jobs){
    var registration=++catalogGeneration;
    catalog={};
    if(!window.crypto||!window.crypto.subtle)return;
    var next={};
    try{await Promise.all(jobs.map(async function(job){var key=keyFor(job.link);var bytes=await window.crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));var id=Array.from(new Uint8Array(bytes)).map(function(n){return n.toString(16).padStart(2,'0');}).join('');next[key]={id:id,job:job};}));}catch(_){return;}
    // A slower previous board must never replace the currently visible catalog.
    if(registration!==catalogGeneration)return;
    catalog=next;pending.splice(0).forEach(function(e){jobEvent(e.name,e.link);});
  }
  function jobEvent(name,link){
    if(!consentEnabled())return;
    var item=catalog[keyFor(link)];if(!item){if(pending.length<30)pending.push({name:name,link:link});return;}
    if(name==='job_impression'||name==='job_open'){var receipt=name+':'+item.id;if(seen[receipt])return;seen[receipt]=true;}
    if(name==='apply_click')outbound={jobId:item.id,outboundId:randomId(),clicked:Date.now(),hiddenAt:null,returned:false};
    emit(name,{jobId:item.id,outboundId:name==='apply_click'?outbound.outboundId:undefined});
    // No live reorder: loaded profile is frozen for this visit. Actions become
    // next-visit signals after the server verifies and durably accepts them.
  }
  async function loadProfile(){
    var epoch=authEpoch;profile={};
    if(!identityReady()||!signedIn()||!choices().personalization||excluded())return;
    try{var token=await window.SUAuth.getToken();var r=await fetch(PROFILE,{headers:{Authorization:'Bearer '+token},credentials:'same-origin',cache:'no-store'});if(!r.ok)throw new Error('profile');var data=await r.json();if(epoch!==authEpoch||!signedIn()||!choices().personalization)return;profile=data.jobs||{};generation++;window.dispatchEvent(new CustomEvent('su:profile-ready',{detail:{generation:generation}}));}catch(e){}
  }
  function tick(){var now=Date.now();if(identityReady()&&choices().analytics&&!excluded()&&!document.hidden&&now-lastActivity<=60000)activeSeconds+=Math.min(5,(now-activeAt)/1000);activeAt=now;}
  function flushEngagement(){tick();if(activeSeconds>=1){emit('page_engagement',{seconds:Math.min(900,Math.round(activeSeconds))});activeSeconds=0;}flush();}
  function visibility(){
    tick();
    if(document.hidden){if(outbound&&!outbound.hiddenAt&&Date.now()-outbound.clicked<10000){outbound.hiddenAt=Date.now();emit('outbound_started',{jobId:outbound.jobId,outboundId:outbound.outboundId});}flushEngagement();}
    else {lastActivity=Date.now();if(outbound&&outbound.hiddenAt){var timing=window.SUPersonalization.away(outbound.hiddenAt,Date.now());emit('outbound_return',Object.assign({jobId:outbound.jobId,outboundId:outbound.outboundId},timing));outbound=null;}}
  }
  async function reset(){
    authEpoch++;var resetEpoch=authEpoch;queue=[];pending=[];seen={};outbound=null;profile={};generation++;
    if(window.SUNewsletter)await window.SUNewsletter.revoke();
    if(resetEpoch!==authEpoch)throw new Error('Account changed. Please retry from your current account.');
    if(signedIn()||visitor||stored('su_analytics_visitor')){var headers={'Content-Type':'application/json'};if(signedIn())headers.Authorization='Bearer '+await window.SUAuth.getToken();if(resetEpoch!==authEpoch)throw new Error('Account changed. Please retry from your current account.');var r=await fetch(PROFILE,{method:'DELETE',headers:headers,body:'{}',credentials:'same-origin'});if(!r.ok)throw new Error('Reset could not finish. Please try again.');}
    if(resetEpoch!==authEpoch)throw new Error('Account changed. Please retry from your current account.');
    if(window.SUBoardExperience&&typeof window.SUBoardExperience.clearHistory==='function')window.SUBoardExperience.clearHistory();
    put('su_analytics_visitor',null);visitor=null;window.dispatchEvent(new CustomEvent('su:profile-ready',{detail:{generation:generation,reset:true}}));
  }
  async function newsletterRequest(token, context, signal){
    if(!choices().analytics||!consentEnabled()||!identifiers())return null;
    var epoch=authEpoch,headers={'Content-Type':'application/json'},item=context.link?catalog[keyFor(context.link)]:null;
    if(context.placement==='job-detail'&&!item)return null;
    if(signedIn())headers.Authorization='Bearer '+await window.SUAuth.getToken();
    else if(!await ensureAnonymous())return null;
    if(epoch!==authEpoch||!choices().analytics||!consentEnabled())return null;
    var response=await fetch('/.netlify/functions/newsletter-attribution',{method:'POST',headers:headers,signal:signal,credentials:'same-origin',body:JSON.stringify({token:token,occurredAt:Date.now(),session:session,visitor:visitor,consent:{analytics:true},page:page(),placement:context.placement,cta:context.cta,jobId:item?item.id:undefined})});
    if(!response.ok)return null;
    var result=await response.json();
    if(epoch!==authEpoch||!choices().analytics||!consentEnabled())return null;
    return result.campaign==='su_'+token?{campaign:result.campaign,jobId:item?item.id:undefined}:null;
  }
  window.SUAnalytics={newsletterRequest:newsletterRequest,emit:emit,job:jobEvent,registerJobs:registerJobs,flush:flush,choices:choices,excluded:excluded,profile:function(){return profile;},generation:function(){return generation;},reset:reset,loadProfile:loadProfile};
  window.suTrack=function(action,company,role,link){
    if(action==='cta'){var eventName={newsletter:'newsletter_click',story:'founder_open',carousel:'board_open'}[company];if(eventName)emit(eventName,{});return;}
    if(action==='themevote'){
      // Explicit feedback still follows the analytics choice. Send promptly, but
      // do not claim storage success: offline/disabled services remain possible.
      if(!choices().analytics||excluded()||['original','girly','poker','mermaid','bratt','noir','beauty','chess'].indexOf(company)<0||['up','down'].indexOf(role)<0)return;
      emit('theme_vote',{theme:company,vote:role});return flush();
    }
    var maps={save:'job_save','tracker-add':'tracker_add','tracker-export':'tracker_export','tracker-status':'tracker_status',look:'theme_change',filter:'filter_change',search:'search_used',note_open:'advice_open',note_view:'advice_impression',signup_open:'newsletter_open',signup_cta:'newsletter_click',note_cta:'newsletter_click'};
    if(action==='save'){jobEvent('job_save',link);return;}
    if(maps[action])emit(maps[action],action==='look'?{theme:company}:action==='filter'?{filter:company}:action==='tracker-status'?{status:role}:/^note_(open|view|cta)$/.test(action)?{adviceId:String(company)}:{});
  };
  window.addEventListener('su:auth-changed',function(event){authEpoch++;queue=[];pending=[];seen={};profile={};outbound=null;generation++;activeSeconds=0;activeAt=Date.now();lastActivity=Date.now();if(event.detail&&event.detail.accountChanged){session=null;try{sessionStorage.removeItem('su_analytics_session');}catch(e){}}loadProfile();if(choices().analytics){emit('page_view',{});if(page()==='tracker')emit('tracker_open',{});if(page()==='privacy')emit('privacy_open',{});}});
  window.addEventListener('su:consent-changed',function(){authEpoch++;queue=[];pending=[];seen={};profile={};outbound=null;generation++;activeSeconds=0;activeAt=Date.now();lastActivity=Date.now();if(!choices().analytics){put('su_analytics_visitor',null);visitor=null;session=null;try{sessionStorage.removeItem('su_analytics_session');}catch(e){}}loadProfile();if(choices().analytics)emit('page_view',{});});
  window.addEventListener('storage',function(e){if(e.key==='su_consent_v3'||e.key==='su_personalization_v1')window.dispatchEvent(new CustomEvent('su:consent-changed'));});
  ['pointerdown','keydown','scroll'].forEach(function(name){window.addEventListener(name,function(){lastActivity=Date.now();},{passive:true});});
  document.addEventListener('visibilitychange',visibility);
  window.addEventListener('pagehide',function(){if(outbound&&outbound.hiddenAt){emit('outbound_unknown',{jobId:outbound.jobId,outboundId:outbound.outboundId});outbound=null;}flushEngagement();});
  setInterval(function(){tick();flush();},5000);setInterval(flushEngagement,30000);
  function start(){emit('page_view',{});if(page()==='privacy')emit('privacy_open',{});if(page()==='tracker')emit('tracker_open',{});if(page()==='suggest')emit('suggest_open',{});loadProfile();}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
}());

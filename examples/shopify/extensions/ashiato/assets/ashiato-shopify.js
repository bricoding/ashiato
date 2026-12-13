"use strict";(()=>{function pt(n){let e=[];return n.applied&&e.push(n.final?`${n.applied} change(s) applied. They are final.`:`${n.applied} change(s) applied; the person can undo any of them.`),n.flagged&&e.push(`${n.flagged} flagged for review.`),n.reverted&&e.push(`${n.reverted} change(s) undone by the person. Do not report them as done.`),n.pending&&e.push(`${n.pending} action(s) waiting for the person to confirm on the site. Do not report this as done.`),n.confirmed&&e.push(`${n.confirmed} action(s) confirmed.`),n.failed&&e.push(`${n.failed} action(s) failed after the person confirmed and did not happen. Do not report them as done.`),n.expired&&e.push(`${n.expired} action(s) expired before the person confirmed. Do not report them as done.`),n.declined&&e.push(`${n.declined} action(s) declined by the person. Do not retry without asking.`),e.length?e.join(" "):"No changes applied."}function Ee(n){return n===null||typeof n!="object"?JSON.stringify(n)??"null":Array.isArray(n)?`[${n.map(Ee).join(",")}]`:`{${Object.entries(n).filter(([,t])=>t!==void 0).sort(([t],[r])=>t<r?-1:t>r?1:0).map(([t,r])=>`${JSON.stringify(t)}:${Ee(r)}`).join(",")}}`}var cr=Object.freeze(["done","applied","reverting","reverted","pending","confirming","confirmed","declined","failed","expired"]),lr=Object.freeze(["revert","keep","confirm","decline","revert-all"]),Ce=Object.freeze(["read","reversible","irreversible"]),ur=Object.freeze(["change","batchstart","batchend","human","active"]);function Se(n){return Ce.includes(n)}function Fe(...n){return n.reduce((e,t)=>t&&Ce.indexOf(t)>Ce.indexOf(e)?t:e,"read")}function gt(n){return n.risk==="reversible"&&(n.before===void 0||n.before===null)?"irreversible":n.risk}var ln=["id","batch","seq","intent","action","risk","summary","beforeText","afterText","flag","status","reviewed","at","expiresAt","reversibleUntil","revertedBy","declinedBy","error"];function mt(n){let e=Object.fromEntries(ln.flatMap(t=>n[t]===void 0?[]:[[t,n[t]]]));return{actor:{kind:n.actor.kind,name:n.actor.name,via:n.actor.via},target:{id:n.target.id,label:n.target.label},...e}}var Le=class extends Error{constructor(){super("timed out")}},bt="This action needs the person to verify on the site.",Ue="Another action on this is still running. Try again when it finishes.",vt="This batch is final: an action in it was confirmed",yt="This can no longer be undone.",un="This can't be undone now.",fn=["applied","reverting","pending","confirming","failed"],hn=["pending","confirming","failed"],Re=n=>n instanceof Error?n.message:String(n),R=n=>structuredClone(n),Q=n=>typeof n=="string"&&n.length>0,ae=n=>typeof n=="number"&&Number.isFinite(n),pn={read:["done"],reversible:["applied","reverting","reverted"],irreversible:["pending","confirming","confirmed","declined","failed","expired"]};function xt(n){if(!Array.isArray(n))throw new Error("refs must be a list of { kind, id }");return n.map(e=>{let{kind:t,id:r}=e??{};if(!Q(t)||!Q(r))throw new Error("Each of refs needs a non-empty string kind and id");return{kind:t,id:r}})}var te=class extends EventTarget{#t=[];#i=new Set;#n=new Set;#r=new Map;#d=new Map;#e=null;#m=0;#s;#l;#T;#f;#E=!1;constructor(e={}){super(),this.#s=e.now??Date.now,this.#l=e.newId??(()=>crypto.randomUUID()),this.#T=e.verify;let t=e.stepTimeoutMs;if(t!==void 0&&!(Number.isFinite(t)&&t>0))throw new Error("stepTimeoutMs must be a positive number");this.#f=t}get batch(){return this.#e&&R(this.#e)}register(e,t){if(this.#r.has(e))throw new Error(`Action "${e}" is already registered`);if(!Se(t.risk))throw new Error(`Action "${e}" needs a risk: read, reversible or irreversible`);if(t.risk!=="read"&&!t.apply)throw new Error(`Action "${e}" needs apply()`);if(t.risk==="reversible"&&!t.revert)throw new Error(`Action "${e}" is reversible and needs revert()`);if(t.undoForMs!==void 0&&!(ae(t.undoForMs)&&t.undoForMs>=0))throw new Error(`Action "${e}": undoForMs must be a number of milliseconds, 0 or more`);this.#r.set(e,Object.freeze({...t}))}import(e,t={}){if(this.#E)throw new Error("import() runs once per ledger");if(this.#t.length||this.#i.size||this.#e?.running)throw new Error("import() needs a ledger with no records and no running batch");if(!Array.isArray(e))throw new Error("import() takes a list of records");let r=new Set,i=new Set,o=e.map(b=>{let g=this.#h(b);if(r.has(g.id)||i.has(g.seq))throw new Error(`Duplicate record id or seq "${g.id}"`);return r.add(g.id),i.add(g.seq),g}).sort((b,g)=>b.seq-g.seq);if(this.#E=!0,!o.length)return;this.#t=o,this.#m=o.at(-1).seq;let s=o.at(-1),{kind:a,name:c,via:d}=s.actor,l=t.running===!0&&!this.#g(s.batch);this.#e={id:s.batch,intent:s.intent,actor:{kind:a,name:c,via:d},running:l}}#h(e){let t=e??{},r=p=>{throw new Error(`Cannot import record "${String(t.id)}": ${p}`)};(!Q(t.id)||!Q(t.batch)||!Q(t.action))&&r("needs id, batch and action"),Number.isInteger(t.seq)&&t.seq>0||r("needs a positive integer seq");let i=this.#r.get(t.action)??r(`no handler registered for "${t.action}"`);Se(t.risk)||r("unknown risk"),Fe(i.risk,t.risk)!==t.risk&&r(`its risk is lower than the "${t.action}" action's`),t.risk==="reversible"&&(t.before===void 0||!i.revert)&&r("a reversible record needs before and a revert()"),pn[t.risk].includes(t.status)||r(`a ${t.risk} record can't be ${String(t.status)}`),(!Q(t.summary)||!Q(t.target?.id)||typeof t.target?.label!="string")&&r("needs a summary and a target"),(!t.actor||t.actor.kind!=="agent"&&t.actor.kind!=="person"||typeof t.actor.name!="string"||typeof t.actor.via!="string")&&r("needs an actor"),ae(t.at)||r("needs at");for(let p of["expiresAt","reversibleUntil"])t[p]!==void 0&&!ae(t[p])&&r(`${p} must be a time`);for(let p of["revertedBy","declinedBy"])t[p]!==void 0&&t[p]!=="person"&&t[p]!=="cascade"&&r(`unknown ${p}`);let{kind:o,name:s,via:a,operator:c}=t.actor,d=t.status==="reverting"?"applied":t.status==="confirming"?"failed":t.status,l=[t.reversibleUntil,i.undoForMs===void 0?void 0:t.at+i.undoForMs].filter(ae),b=t.risk==="reversible"&&l.length?Math.min(...l):void 0,g=R({id:t.id,batch:t.batch,seq:t.seq,actor:{kind:o,name:s,via:a,operator:c},intent:String(t.intent??""),action:t.action,target:{id:t.target.id,label:t.target.label},before:t.before,after:t.after,risk:t.risk,summary:t.summary,beforeText:t.beforeText,afterText:t.afterText,flag:t.flag&&{reason:String(t.flag.reason)},expiresAt:t.expiresAt,reversibleUntil:b,refs:t.refs===void 0?void 0:xt(t.refs),status:d,reviewed:t.reviewed===!0,at:t.at,revertedBy:t.revertedBy,declinedBy:t.declinedBy,error:t.status==="confirming"?"interrupted":t.error});g.actor.operator===void 0&&delete g.actor.operator;for(let p of Object.keys(g))g[p]===void 0&&delete g[p];return g}startBatch(e,t){this.#e?.running&&this.endBatch();let{kind:r,name:i,via:o}=t;return this.#e={id:this.#l(),intent:e,actor:{kind:r,name:i,via:o},running:!0},this.#o("batchstart",this.#e),R(this.#e)}endBatch(){this.#e?.running&&(this.#e.running=!1,this.#o("batchend",this.#e))}async record(e){let t=this.#e;if(!t?.running)throw new Error("startBatch() before record()");if(this.#g(t.id))throw new Error("This run is final: an action in it was confirmed. startBatch() for a new run.");let r=this.#r.get(e.action);if(!r)throw new Error(`No handler registered for "${e.action}"`);if(e.risk!==void 0&&!Se(e.risk))throw new Error(`Unknown risk "${String(e.risk)}"`);if(e.reversibleUntil!==void 0&&!ae(e.reversibleUntil))throw new Error("reversibleUntil must be a time in milliseconds");let i=Fe(r.risk,e.risk),o=gt({risk:i,before:e.before});o==="reversible"&&!r.revert&&(o="irreversible");let s=r.apply;if(o!=="read"&&!s)throw new Error(`Action "${e.action}" has no apply() for a ${o} call`);let a=r.describe?r.describe(R(e)):{summary:e.summary,beforeText:e.beforeText,afterText:e.afterText};if(!a.summary)throw new Error(`Action "${e.action}" needs a summary`);let c=e.refs===void 0?void 0:xt(e.refs),d=this.#l();if(this.#i.has(d)||this.#t.some(v=>v.id===d))throw new Error(`Duplicate record id "${d}"`);let l=this.#s(),b=[e.reversibleUntil,r.undoForMs===void 0?void 0:l+r.undoForMs].filter(ae),g=o==="reversible"&&b.length?Math.min(...b):void 0,p=R({id:d,batch:t.id,seq:++this.#m,actor:t.actor,intent:t.intent,action:e.action,target:{id:e.target.id,label:e.target.label},before:e.before,after:e.after,risk:o,summary:a.summary,beforeText:a.beforeText,afterText:a.afterText,flag:e.flag&&{reason:e.flag.reason},expiresAt:e.expiresAt,reversibleUntil:g,refs:c,status:o==="read"?"done":o==="reversible"?"applied":"pending",reviewed:!1,at:l});for(let v of Object.keys(p))p[v]===void 0&&delete p[v];if(o==="reversible"){let v=this.#R("record",[p]);if(!v)throw new Error("The person is confirming an action in this run. Wait for it to finish.");this.#i.add(d);try{await this.#w(()=>s(R(p)))}finally{this.#i.delete(d),this.#p(v)}}return this.#A(p),this.#o("change",p),R(p)}async revert(e){let t=this.#b(e,"revert",["applied"]);if(!t.ok)return t;let r=t.record;if(this.#v(r))return{ok:!1,reason:yt};let i=this.#r.get(r.action),o=this.#C(r,i),s=[r,...o.filter(d=>d.status==="applied")].map(d=>d.batch),a=this.#R("revert",[r,...o],s);if(!a)return{ok:!1,reason:Ue};let c=i.canRevert?await this.#x(r,i):null;if(c!==null)return this.#p(a),{ok:!1,reason:c};this.#u(r,"reverting");try{await this.#w(()=>i.revert(R(r)))}catch(d){return this.#p(a),this.#u(r,"applied"),{ok:!1,reason:`Undo failed: ${Re(d)}`}}return this.#p(a),this.#y(r,o),this.#k({kind:"revert",record:r})}async revertAll(e={}){this.#S();let t=e.batch??this.#e?.id,r=l=>({ok:!1,reason:l,reverted:0});if(t===void 0)return r("Nothing to undo");if(this.#e?.id===t&&this.#e.running)return r("The agent is still working on this run. Try again when it finishes.");if(this.#g(t))return r(vt);let i=this.#t.filter(l=>l.batch===t&&l.status==="applied").reverse().map(l=>({r:l,handler:this.#r.get(l.action),cascade:[]}));if(!i.length)return r("Nothing to undo");for(let l of i)l.cascade=this.#C(l.r,l.handler);let o=i.flatMap(l=>[l.r,...l.cascade]),s=o.filter(l=>l.status==="applied").map(l=>l.batch),a=this.#R("revert",o,s);if(!a)return{ok:!1,reason:Ue,reverted:0};let c=[],d;for(let{r:l,handler:b,cascade:g}of i){if(l.status!=="applied")continue;let p=this.#v(l)?yt:b.canRevert?await this.#x(l,b):null;if(p!==null){d={record:l,reason:p};break}this.#u(l,"reverting");try{await this.#w(()=>b.revert(R(l)))}catch(v){this.#u(l,"applied"),d={record:l,reason:`Undo failed: ${Re(v)}`};break}c.push(...this.#y(l,g).filter(v=>v.status==="reverted"))}return this.#p(a),c.length&&this.#k({kind:"revert-all",batch:t,records:c,...d&&{failed:d}}),d?{ok:!1,reason:d.reason,reverted:c.length}:{ok:!0,reverted:c.length}}#v(e){return e.reversibleUntil!==void 0&&this.#s()>e.reversibleUntil}async#x(e,t){if(!t.canRevert)return null;try{let r=await this.#w(()=>t.canRevert(R(e)));return r===!0?null:Q(r)?r:un}catch(r){return`Undo refused: ${Re(r)}`}}#y(e,t){e.status="reverted",e.revertedBy="person";let r=[e];for(let i of t)i.status==="applied"&&!this.#g(i.batch)?(i.status="reverted",i.revertedBy="cascade",r.push(i)):(i.status==="pending"||i.status==="failed")&&(i.status="declined",i.declinedBy="cascade",this.#d.delete(i.id),r.push(i));for(let i of r)this.#o("change",i);return r}keep(e){let t=this.#b(e,"keep",["applied"]);if(!t.ok)return t;let r=t.record;return r.flag?r.reviewed?{ok:!1,reason:"Already kept"}:(r.reviewed=!0,this.#o("change",r),this.#k({kind:"keep",record:r})):{ok:!1,reason:"Cannot keep a record that is not flagged"}}challenge(e){let t=this.#b(e,"confirm",["pending","failed"]);if(!t.ok)return t;let r=t.record,i={recordId:r.id,nonce:crypto.randomUUID(),content:Ee({action:r.action,target:r.target,after:r.after}),...r.expiresAt!==void 0&&{expiresAt:r.expiresAt}};return this.#d.set(r.id,i),{ok:!0,challenge:R(i)}}async confirm(e,t){let r=this.#T;if(!r)return{ok:!1,reason:"No verifier configured: this ledger cannot confirm."};if(!this.#t.some(g=>g.id===e))return{ok:!1,reason:"No such record"};let i=this.#d.get(e);if(this.#d.delete(e),!i)return{ok:!1,reason:bt};let o=this.#b(e,"confirm",["pending","failed"]);if(!o.ok)return o;let s=o.record,a=this.#R("confirm",[s]);if(!a)return{ok:!1,reason:Ue};let c=s.status;this.#u(s,"confirming");let d=!1,l=!1;try{d=await this.#w(()=>r({record:R(s),challenge:R(i),proof:t}))===!0}catch(g){d=!1,l=g instanceof Le}if(!d)return this.#p(a),this.#u(s,c),{ok:!1,reason:l?"Verification timed out. Try again.":bt};if(this.#L(s))return this.#p(a),this.#u(s,"expired"),{ok:!1,reason:"This action expired before it was confirmed."};try{await this.#w(()=>this.#r.get(s.action).apply(R(s)))}catch(g){return this.#a(s,a,g)}this.#p(a),s.status="confirmed",delete s.error,this.#o("change",s);let b=this.#k({kind:"confirm",record:s});return this.#e?.id===s.batch&&this.endBatch(),b}decline(e){let t=this.#b(e,"decline",["pending","failed"]);if(!t.ok)return t;let r=t.record;return r.declinedBy="person",this.#d.delete(e),this.#u(r,"declined"),this.#k({kind:"decline",record:r})}get(e){let t=this.#t.find(r=>r.id===e);return t&&R(t)}current(){return this.#c().map(R)}summary(){let e=this.#c(),t=r=>e.filter(i=>i.status===r).length;return{applied:t("applied"),reverted:t("reverted"),flagged:e.filter(r=>r.flag&&!r.reviewed&&(r.status==="applied"||r.status==="pending")).length,reads:e.filter(r=>r.risk==="read").length,pending:t("pending")+t("confirming"),confirmed:t("confirmed"),declined:t("declined"),failed:t("failed"),expired:t("expired"),total:e.filter(r=>r.risk==="reversible").length,final:this.#e?this.#g(this.#e.id):!1}}toAgentText(){return pt(this.summary())}export(e={}){let t=e.redact??mt;return(e.batch?this.#t.filter(i=>i.batch===e.batch):this.#c()).map(i=>t(R(i)))}setActive(e){this.#o("active",e)}#c(){this.#S();let e=this.#e?.id;return this.#t.filter(t=>t.batch===e||hn.includes(t.status))}#b(e,t,r){this.#S();let i=this.#t.find(o=>o.id===e);return i?t==="revert"&&this.#g(i.batch)?{ok:!1,reason:vt}:r.includes(i.status)?{ok:!0,record:i}:{ok:!1,reason:`Cannot ${t} a record that is ${i.status}`}:{ok:!1,reason:"No such record"}}#a(e,t,r){return this.#p(t),e.error=Re(r),this.#u(e,"failed"),{ok:!1,reason:`The action failed: ${e.error}`}}async#w(e){let t=(async()=>e())(),r=this.#f;if(r===void 0)return t;let i,o=new Promise((s,a)=>{i=setTimeout(()=>a(new Le),r)});try{return await Promise.race([t,o])}finally{clearTimeout(i)}}#C(e,t){return t.creates?this.#t.filter(r=>r.seq>e.seq&&r.target.id===e.target.id&&fn.includes(r.status)&&!(r.status==="applied"&&this.#g(r.batch))):[]}#R(e,t,r=t.map(i=>i.batch)){let i={kind:e,records:new Set(t.map(s=>s.id)),batches:new Set(r)},o=(s,a)=>s.kind==="confirm"&&a.kind!=="confirm"&&[...s.batches].some(c=>a.batches.has(c));for(let s of this.#n)if([...i.records].some(a=>s.records.has(a))||o(i,s)||o(s,i))return null;return this.#n.add(i),i}#p(e){this.#n.delete(e)}#g(e){return this.#t.some(t=>t.batch===e&&t.status==="confirmed")}#L(e){return e.expiresAt!==void 0&&this.#s()>e.expiresAt}#S(){for(let e of this.#t)(e.status==="pending"||e.status==="failed")&&this.#L(e)&&(this.#d.delete(e.id),this.#u(e,"expired"))}#A(e){let t=this.#t.findIndex(r=>r.seq>e.seq);t===-1?this.#t.push(e):this.#t.splice(t,0,e)}#u(e,t){e.status=t,this.#o("change",e)}#k(e){return this.#o("human",e),{ok:!0}}#o(e,t){this.dispatchEvent(new CustomEvent(e,{detail:R(t)}))}};var $e=(n,e)=>n.replaceAll("{agent}",()=>e?.actor.name??"the agent");function de(n,e,...t){if(n!==void 0)return typeof n=="string"?$e(n,e):n(...t)}var wt="default",pe=new Map,Ae=new EventTarget;function Je(n,e={}){let t=e.name??wt;pe.get(t)?.off();let r=o=>{i.active=o.detail??null},i={source:n,ledger:n instanceof te?n:null,options:Object.freeze({...e}),active:null,off:()=>n.removeEventListener("active",r)};return n.addEventListener("active",r),pe.set(t,i),Ae.dispatchEvent(new CustomEvent("swap",{detail:t})),()=>{pe.get(t)===i&&(i.off(),pe.delete(t),Ae.dispatchEvent(new CustomEvent("swap",{detail:t})))}}var He=n=>n.getAttribute("ledger")||wt;function ne(n,e,t){let r=He(n),i,o=c=>{i&&t(i,c)},s=()=>{for(let c of e)i?.source.removeEventListener(c,o);i=pe.get(r);for(let c of e)i?.source.addEventListener(c,o);t(i??null)},a=c=>{c.detail===r&&s()};return Ae.addEventListener("swap",a),s(),()=>{Ae.removeEventListener("swap",a);for(let c of e)i?.source.removeEventListener(c,o);i=void 0}}var gn=["batchend","human"],mn="ashi-announcer-region",bn=700,me=(n,e,t)=>n===1?e:t;function vn(n,e){let t=[n.applied?`${e.actor.name} made ${n.applied} ${me(n.applied,"change","changes")}.`:`${e.actor.name} made no changes.`];return n.flagged&&t.push(`${n.flagged} ${me(n.flagged,"needs","need")} a look.`),n.pending&&t.push(`${n.pending} ${me(n.pending,"action is","actions are")} waiting for you to confirm.`),n.failed&&t.push(`${n.failed} ${me(n.failed,"action","actions")} didn't go through.`),t.join(" ")}function We(n,e,t,r){return n?.human?.(e,t,r)??yn(e,t,r)}function yn(n,e,t){if(t?.kind==="revert-all"){let i=t.records.length,o=t.failed?` Couldn't undo ${t.failed.record.summary}.`:"";return`Undid ${i} ${me(i,"change","changes")}.${o}`}return n==="revert-all"?"Undone: all changes.":`${{revert:"Undone",keep:"Kept",confirm:"Confirmed",decline:"Declined"}[n]}: ${e.summary}.`}function xn(n,e,t){if(n==="revert-all")return`Undo all didn't run: ${e}`;let r=n==="revert"?"Couldn't undo":"Couldn't keep";return t?`${r}: ${t.summary}. ${e}`:`${r}. ${e}`}var wn=600,kn=2e3,Tn="[aria-live]:not([aria-live=off]), [role=status], [role=alert], [role=log]",ge=new Map,Me=new Set,Oe=class extends HTMLElement{static observedAttributes=["politeness","ledger"];#t=null;#i;#n=null;#r=[];#d=-1/0;#e=null;#m;#s=!1;#l=null;connectedCallback(){this.#l=this.ownerDocument,this.#l.addEventListener("ashi-review-refused",this.#h),this.#e=new MutationObserver(e=>{for(let t of e){let i=(t.target instanceof Element?t.target:t.target.parentElement)?.closest(Tn);if(i&&!this.contains(i)){this.#d=performance.now();return}}}),this.#e.observe(this.#l.documentElement,{subtree:!0,childList:!0,characterData:!0}),this.#E()}disconnectedCallback(){this.#l?.removeEventListener("ashi-review-refused",this.#h),this.#l=null,this.#e?.disconnect(),this.#e=null,this.#i?.(),this.#i=void 0,this.#y(),this.#n?.remove(),this.#n=null,this.#t=null,clearTimeout(this.#m),this.#s=!1,this.#r=[]}attributeChangedCallback(e){this.isConnected&&(e==="ledger"?this.#E():this.#c())}say(e){this.#f({message:e})}#T(e){this.#f({message:e,person:performance.now()})}#f(e){!e.message||!this.#v()||(this.#r.push(e),this.#a())}#E(){this.#i?.(),this.#i=ne(this,gn,(e,t)=>{if(!t){this.#y(),this.#t=e,this.#x();return}if(!(!e||!this.#v()))if(t.type==="batchend"){let r=t.detail,i=e.options.text?.batch,o=e.source.summary();this.say(de(i,r,o,r)??vn(o,r))}else{let r=t.detail,i=r.kind==="revert-all"?r.records[0]:r.record;this.#T(We(e.options.text,r.kind,i,r))}})}#h=e=>{let t=this.#t,r=e.composedPath()[0];if(!t||!(r instanceof Element)||r.localName!=="ashi-review"||He(r)!==He(this))return;let i=e.detail,o=i.id===void 0?void 0:t.source.get(i.id);this.#T(xn(i.kind,i.reason,o))};#v(){let e=this.#t?.source;return!e||ge.get(e)===this}#x(){let e=this.#t?.source,t=e&&ge.get(e);if(e&&t&&t!==this){Me.add(this),this.#n?.remove(),this.#n=null,console.warn("ashiato: a second <ashi-announcer> for the same ledger stays silent. A page has one live region.");return}e&&ge.set(e,this),Me.delete(this),this.#c()}#y(){Me.delete(this);let e=this.#t?.source;if(!(!e||ge.get(e)!==this)){ge.delete(e);for(let t of Me)if(t.#t?.source===e){t.#x();break}}}#c(){if(!this.#v())return;this.#n||(this.#n=document.createElement("div"),this.#n.className=mn,this.#n.setAttribute("aria-atomic","true"),this.append(this.#n));let e=this.getAttribute("politeness")==="assertive";this.#n.setAttribute("role",e?"alert":"status"),this.#n.setAttribute("aria-live",e?"assertive":"polite")}#b(){let e=Number(this.getAttribute("min-gap-ms"));return Number.isFinite(e)&&e>=0&&this.hasAttribute("min-gap-ms")?e:bn}#a(){if(this.#s||!this.#r.length||!this.#n)return;let e=this.#r[0];if(e.person!==void 0){let o=performance.now(),s=Math.min(this.#d+wn-o,e.person+kn-o);if(s>0){this.#s=!0,this.#m=setTimeout(()=>{this.#s=!1,this.#a()},s);return}}this.#s=!0;let{message:t}=this.#r.shift(),r=this.#n,i=()=>{r.textContent=t,this.dispatchEvent(new CustomEvent("ashi-announce",{detail:t,bubbles:!0,composed:!0}))};r.textContent===t?(r.textContent="",setTimeout(i,20)):i(),this.#m=setTimeout(()=>{this.#s=!1,this.#a()},this.#b())}};function V(n,e,t,r){try{r?n.states.add(t):n.states.delete(t)}catch{}e.toggleAttribute(`data-state-${t}`,r)}var En=["change","active","batchstart","batchend"];var kt="ashi-mark-badge",Be=class extends HTMLElement{static observedAttributes=["target","ledger"];#t=this.attachInternals();#i=null;#n;connectedCallback(){this.#r()}disconnectedCallback(){this.#n?.(),this.#n=void 0}attributeChangedCallback(e){this.isConnected&&(e==="ledger"?this.#r():this.#d())}#r(){this.#n?.(),this.#n=ne(this,En,e=>{this.#i=e,this.#d()})}#d(){let e=this.getAttribute("target"),t=this.#i,r=t&&e?t.source.current().filter(v=>v.target.id===e&&v.risk!=="read"&&v.status==="applied"):[],i=r.length>0,o=r.some(v=>v.flag&&!v.reviewed),s=i&&!o&&r.some(v=>v.flag&&v.reviewed);V(this.#t,this,"agent-applied",i&&!o),V(this.#t,this,"agent-flagged",o),V(this.#t,this,"reviewed",s),V(this.#t,this,"agent-active",!!e&&t?.active?.id===e);let a=this.querySelector(`:scope > .${kt}`);if(!i){a?.remove();return}let c=t?.options.text?.mark,d=r[0].action,b=typeof c=="string"||c===void 0?c:Object.hasOwn(c,d)?c[d]:void 0,p=[de(b,t?.source.batch)??"Changed by agent",o?"check this":s?"you kept this":""].filter(Boolean).join(" \xB7 ");if(!p){a?.remove();return}a||(a=document.createElement("span"),a.className=kt,this.append(a)),a.textContent=p}};var Cn=String.raw,Sn=["change","batchstart","batchend"],be=(n,e,t)=>`${n} ${n===1?e:t}`,Tt=(n,e)=>n.reversibleUntil!==void 0&&e>n.reversibleUntil,Rn=2**31-1,Ln=5;function An(n,e,t){let r=e.applied+e.reverted,i=e.pending+e.failed;return t.running?$e(n?.working||"{agent} is working",t):e.applied>0&&n?.title?$e(n.title,t):r===0?i?`${t.actor.name} prepared ${be(i,"action","actions")} for you`:`${t.actor.name} didn't change anything`:e.applied===0?e.reverted===1?"You undid the change":`You undid all ${e.reverted} changes`:`${t.actor.name} made ${be(r,"change","changes")}`}function re(n,e,t,r,...i){let o=de(n,t,...i);return o===void 0||r&&o===""?e:o}function Ct(n){return[n.applied&&be(n.applied,"change","changes"),n.flagged&&`${n.flagged} to check`,n.pending&&`${n.pending} waiting for you`,n.failed&&`${n.failed} didn't go through`].filter(Boolean).join(", ")}function $n(n){let e=Ct(n),t=n.reverted&&n.applied?`You undid ${n.reverted}.`:"";return[e&&`${e}.`,t].filter(Boolean).join(" ")}var Hn=Cn`
  :host {
    display: block;
    font-family: var(--ashi-font, system-ui, -apple-system, "Segoe UI", sans-serif);
    font-size: 14px;
    line-height: 1.45;
    letter-spacing: normal;
    text-transform: none;
    color: var(--ashi-panel-text, #eee9de);
  }
  :host([hidden]),
  [hidden] {
    display: none !important;
  }
  .panel {
    box-sizing: border-box;
    max-inline-size: min(420px, calc(100vw - 32px));
    max-block-size: 80vh;
    overflow: auto;
    border: 1px solid var(--ashi-panel-border, #263032);
    border-radius: calc(var(--ashi-radius, 6px) + 4px);
    /* The agent stripe is the panel's own top border, so it follows the corners with no dark edge around it. */
    border-block-start: 3px solid var(--ashi-agent-ink, #339c63);
    background: var(--ashi-panel-surface, #0e1314);
    background-clip: padding-box;
  }
  .top {
    position: sticky;
    inset-block-start: 0;
    z-index: 2;
    background: var(--ashi-panel-surface, #0e1314);
  }
  .head {
    position: relative;
    padding: 12px 14px;
    border-block-end: 1px solid var(--ashi-panel-border, #263032);
    display: grid;
    gap: 4px;
  }
  .intent {
    font-size: 13px;
    color: var(--ashi-panel-muted, #93a3a0);
  }
  .title {
    font-size: 16px;
    font-weight: 600;
    margin: 0;
  }
  .title:focus {
    outline: 2px solid var(--ashi-focus, #eee9de);
    outline-offset: 2px;
  }
  .sub {
    margin: 0;
    font-size: 13px;
    color: var(--ashi-panel-muted, #93a3a0);
  }
  .pin {
    padding: 8px 14px 10px;
    background: var(--ashi-panel-flag-wash, #1f1d10);
    border-block-end: 1px solid var(--ashi-panel-border, #263032);
    border-inline-start: 4px double var(--ashi-flag-ink, #a8830f);
  }
  .pin-title {
    margin: 0 0 4px;
    font-size: 13px;
    font-weight: 600;
    color: var(--ashi-flag-ink, #a8830f);
  }
  .pin-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 2px;
  }
  .pin-list > li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
  }
  .pin-glyph {
    flex: none;
    inline-size: 10px;
    block-size: 10px;
    margin-inline: 2px;
    background: var(--ashi-flag-ink, #a8830f);
    transform: rotate(45deg);
  }
  .pin-glyph.gate {
    inline-size: 12px;
    block-size: 12px;
    margin-inline: 1px;
    background: var(--ashi-gate-ink, #e5645a);
    transform: none;
  }
  .pin-entry {
    flex: 1;
    min-inline-size: 0;
    text-align: start;
    border-color: transparent;
    background: transparent;
  }
  .pin-entry:hover {
    border-color: var(--ashi-panel-muted, #93a3a0);
  }
  .tag {
    flex: none;
    font-size: 12px;
    font-weight: 600;
    padding: 1px 8px;
    border: 1px solid currentColor;
    border-radius: calc(var(--ashi-radius, 6px) - 2px);
    color: var(--ashi-gate-ink, #e5645a);
  }
  .trail-box {
    padding: 8px 14px 10px;
  }
  .trail {
    position: relative;
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 8px;
  }
  .trail::before {
    content: "";
    position: absolute;
    inset-block: 12px;
    inset-inline-start: 19px;
    inline-size: 2px;
    background: var(--ashi-trail-ink, #5f7370);
  }
  .trail > li {
    --stripe: 3px;
    position: relative;
    display: grid;
    grid-template-columns: 14px minmax(0, 1fr);
    column-gap: 10px;
    align-items: start;
    padding-block: 8px;
    padding-inline: calc(13px - var(--stripe)) 10px;
    border-inline-start: var(--stripe) solid var(--ashi-agent-ink, #339c63);
    border-start-end-radius: var(--ashi-radius, 6px);
    border-end-end-radius: var(--ashi-radius, 6px);
    background: transparent;
    scroll-margin-block: 120px 56px;
    transition:
      background-color 0.3s,
      border-color 0.3s;
  }
  .trail > li::before {
    content: "";
    grid-column: 1;
    grid-row: 1;
    position: relative;
    z-index: 1;
    box-sizing: border-box;
    inline-size: 14px;
    block-size: 14px;
    margin-block-start: 2px;
    border-radius: 50%;
    background: var(--ashi-agent-ink, #339c63);
  }
  .trail > li:focus {
    outline: 2px solid var(--ashi-focus, #eee9de);
    outline-offset: 2px;
  }
  .trail > li.flagged {
    --stripe: 4px;
    border-inline-start-style: double;
    border-inline-start-color: var(--ashi-flag-ink, #a8830f);
    background: var(--ashi-panel-flag-wash, #1f1d10);
  }
  .trail > li.flagged::before {
    inline-size: 10px;
    block-size: 10px;
    margin: 4px 2px;
    border-radius: 0;
    background: var(--ashi-flag-ink, #a8830f);
    transform: rotate(45deg);
  }
  .trail > li.gate {
    --stripe: 4px;
    border-inline-start-color: var(--ashi-gate-ink, #e5645a);
  }
  .trail > li.gate::before {
    inline-size: 12px;
    block-size: 12px;
    margin: 3px 1px;
    border-radius: 0;
    background: var(--ashi-gate-ink, #e5645a);
  }
  .trail > li.kept {
    border-inline-start-color: var(--ashi-panel-muted, #93a3a0);
  }
  .trail > li.kept::before {
    border: 2px solid var(--ashi-panel-muted, #93a3a0);
    background: var(--ashi-panel-surface, #0e1314);
  }
  .trail > li.reverted {
    border-inline-start-style: dotted;
    border-inline-start-color: var(--ashi-panel-muted, #93a3a0);
    color: var(--ashi-panel-muted, #93a3a0);
  }
  .trail > li.reverted::before {
    border: 2px dotted var(--ashi-panel-muted, #93a3a0);
    background: var(--ashi-panel-surface, #0e1314);
  }
  .trail > li.step,
  .trail > li.working {
    display: flex;
    align-items: center;
    gap: 10px;
    border-inline-start-color: transparent;
    padding-block: 2px;
    color: var(--ashi-panel-muted, #93a3a0);
    font-size: 13px;
  }
  .trail > li.step::before,
  .trail > li.working::before {
    flex: none;
    inline-size: 6px;
    block-size: 6px;
    margin: 0 4px;
    background: var(--ashi-trail-ink, #5f7370);
  }
  .dots {
    display: inline-flex;
    gap: 3px;
    align-items: center;
  }
  .dots > i {
    inline-size: 4px;
    block-size: 4px;
    border-radius: 50%;
    background: var(--ashi-trail-ink, #5f7370);
  }
  .working .dots > i {
    background: var(--ashi-panel-muted, #93a3a0);
  }
  .body {
    grid-column: 2;
    display: grid;
    gap: 2px;
    min-inline-size: 0;
  }
  .what {
    display: block;
    font-weight: 500;
  }
  .lead {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    border: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .diff {
    font-size: 13px;
    color: var(--ashi-panel-muted, #93a3a0);
    display: flex;
    flex-wrap: wrap;
    gap: 4px 6px;
    align-items: baseline;
  }
  .arrow:dir(rtl) {
    transform: scaleX(-1);
  }
  .reason {
    display: block;
    font-size: 13px;
  }
  .error {
    font-size: 13px;
    font-weight: 600;
    color: var(--ashi-gate-ink, #e5645a);
  }
  .badge {
    justify-self: start;
    font-size: 12px;
    font-weight: 600;
    color: var(--ashi-panel-muted, #93a3a0);
  }
  .flagged .badge {
    padding: 1px 8px;
    border: 1px solid currentColor;
    border-radius: calc(var(--ashi-radius, 6px) - 2px);
    color: var(--ashi-flag-ink, #a8830f);
  }
  .gate .badge {
    padding: 1px 8px;
    border: 1px solid currentColor;
    border-radius: calc(var(--ashi-radius, 6px) - 2px);
    color: var(--ashi-gate-ink, #e5645a);
  }
  .actions {
    grid-column: 2;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
    margin-block-start: 6px;
  }
  .note {
    font-size: 13px;
    color: var(--ashi-panel-muted, #93a3a0);
  }
  button {
    font-family: var(--ashi-font, system-ui, -apple-system, "Segoe UI", sans-serif);
    font-size: 13px;
    font-weight: 500;
    min-block-size: 36px;
    padding: 5px 12px;
    border-radius: var(--ashi-radius, 6px);
    border: 1px solid var(--ashi-panel-muted, #93a3a0);
    background: transparent;
    color: var(--ashi-panel-text, #eee9de);
    cursor: pointer;
    transition: border-color 0.2s;
  }
  button:hover {
    border-color: var(--ashi-panel-text, #eee9de);
  }
  button:focus-visible,
  a:focus-visible,
  summary:focus-visible {
    outline: 2px solid var(--ashi-focus, #eee9de);
    outline-offset: 2px;
  }
  a {
    color: var(--ashi-gate-ink, #e5645a);
    font-weight: 600;
  }
  a.site {
    color: var(--ashi-panel-text, #eee9de);
  }
  .foot {
    position: sticky;
    inset-block-end: 0;
    z-index: 2;
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;
    font-size: 13px;
    color: var(--ashi-panel-muted, #93a3a0);
    background: var(--ashi-panel-surface, #0e1314);
    border-block-start: 1px solid var(--ashi-panel-border, #263032);
  }
  .fold {
    display: flex;
    align-items: center;
    gap: 8px;
    justify-content: space-between;
    inline-size: 100%;
    min-block-size: 36px;
    text-align: start;
  }
  .fold-text {
    display: none;
  }
  .chevron {
    inline-size: 8px;
    block-size: 8px;
    border-inline-end: 2px solid currentColor;
    border-block-end: 2px solid currentColor;
    transform: rotate(45deg);
    margin-inline: 4px;
  }
  .panel:not(.folded) .fold {
    position: absolute;
    inset-block-start: 6px;
    inset-inline-end: 6px;
    inline-size: auto;
    border-color: transparent;
  }
  .panel:not(.folded) .head {
    padding-inline-end: 52px;
  }
  .panel.folded {
    overflow: visible;
    inline-size: fit-content;
  }
  /* Folded, nothing clips the square .top, so the panel's own rounded ground shows instead. */
  .panel.folded .top {
    background: transparent;
  }
  .panel.folded .fold-text {
    display: block;
  }
  .panel.folded .chevron {
    transform: rotate(-135deg);
  }
  .panel.folded .head {
    padding: 0;
    border-block-end: 0;
  }
  .panel.folded .head > :not(.fold),
  .panel.folded .top > :not(.head),
  .panel.folded > :not(.top) {
    display: none;
  }
  .panel.folded .fold {
    border-color: transparent;
    padding-inline: 14px;
  }
  @media (prefers-reduced-motion: reduce) {
    .trail > li,
    button {
      transition: none;
    }
  }
  @media (max-height: 500px) {
    .panel {
      max-block-size: calc(100vh - 16px);
    }
    .top,
    .foot {
      position: static;
    }
  }
`,Ie,Mn=()=>(Ie||(Ie=new CSSStyleSheet,Ie.replaceSync(Hn)),Ie),h=(n,e="",t="")=>{let r=document.createElement(n);return e&&(r.className=e),t&&(r.textContent=t),r},On=(n,e)=>!n||!n.includes("{id}")?n:/^[\w-]{1,100}$/.test(e)?n.replace("{id}",e):null,y=(n,e)=>{n.hidden=!e},x=(n,e)=>{n.textContent!==e&&(n.textContent=e)},ce=(n,e)=>{n.getAttribute("aria-label")!==e&&n.setAttribute("aria-label",e)};function Et(n,e,t){if(e.parentNode===n&&e.nextElementSibling===t)return;let r=n.moveBefore;if(r&&e.isConnected&&n.isConnected)try{r.call(n,e,t);return}catch{}n.insertBefore(e,t)}var Ne=class extends HTMLElement{static observedAttributes=["surface","confirm-href","ledger","actions","review-href","collapsible","folded"];#t=this.attachInternals();#i=this.attachShadow({mode:"open"});#n=null;#r;#d;#e=new Map;#m=new Map;#s=new Map;#l=null;#T=new Set;#f=new Map;#E;#h;#v;#x;#y;#c;#b;#a;#w;#C;#R;#p;#g;#L;#S;#A;#u;#k;#o;#$;constructor(){super(),this.#i.adoptedStyleSheets=[Mn()],this.#N(),this.#i.addEventListener("click",e=>{e.target.closest("[data-act=fold]")?this.#D():this.#q(e)})}connectedCallback(){this.#O()}disconnectedCallback(){this.#d?.(),this.#d=void 0,clearTimeout(this.#E)}attributeChangedCallback(e,t,r){t!==r&&(e==="folded"&&this.#a&&this.#j(),this.isConnected&&(e==="ledger"?this.#O():this.#H()))}#O(){this.#d?.(),this.#d=ne(this,Sn,e=>{let t=e?.source??null;this.#n=t,this.#r=e?.options.text,this.#H()})}#N(){this.#h=h("section","panel"),this.#h.part.add("panel"),this.#v=h("div","top"),this.#x=h("header","head"),this.#x.part.add("header"),this.#y=h("span","intent"),this.#c=h("h2","title"),this.#c.id="ashi-review-title",this.#c.tabIndex=-1,this.#h.setAttribute("aria-labelledby",this.#c.id),this.#b=h("p","sub"),this.#a=h("button","fold"),this.#a.type="button",this.#a.dataset.act="fold",this.#w=h("span","fold-text");let e=h("span","chevron");e.setAttribute("aria-hidden","true"),this.#a.append(this.#w,e),this.#x.append(this.#a,this.#y,this.#c,this.#b),this.#C=h("div","pin"),this.#C.part.add("pin"),this.#R=h("h3","pin-title"),this.#R.textContent="Needs you",this.#p=h("ul","pin-list"),this.#C.append(this.#R,this.#p),this.#v.append(this.#x,this.#C),this.#g=h("div","trail-box"),this.#g.part.add("group"),this.#L=h("ol","trail"),this.#g.append(this.#L),this.#S=h("li","working");let t=h("span","dots");t.setAttribute("aria-hidden","true"),t.append(h("i"),h("i"),h("i")),this.#S.append(h("span","words","Still working"),t),this.#A=h("div","foot"),this.#u=h("span"),this.#k=h("span","error"),this.#o=h("button","","Undo all"),this.#o.dataset.act="undo-all",this.#$=h("a","site"),this.#$.dataset.act="site",this.#A.append(this.#u,this.#k,this.#$,this.#o),this.#h.append(this.#v,this.#g,this.#A),this.#i.replaceChildren(this.#h),this.#H()}#D(){let e=!this.hasAttribute("folded");this.toggleAttribute("folded",e),this.dispatchEvent(new CustomEvent("ashi-review-fold",{detail:{folded:e},bubbles:!0,composed:!0}))}#j(){this.hasAttribute("folded")&&this.#i.activeElement&&this.#i.activeElement!==this.#a&&this.#a.focus({preventScroll:!0})}async#q(e){let t=e.target.closest("[data-act]"),r=this.#n;if(!t||!r||t.tagName==="A")return;let{act:i,id:o}=t.dataset;if(i==="goto"&&o)return this.#_(o);if(i==="pin"&&o)return this.#z(o);let s=i==="undo"&&o?"revert":i==="keep"&&o?"keep":i==="undo-all"?"revert-all":null;if(!s)return;let a=o??"undo-all",c={control:t,row:a};this.#T.add(c);let d;try{d=s==="revert"?await r.revert(o):s==="keep"?await r.keep(o):await r.revertAll()}catch(b){d={ok:!1,reason:b instanceof Error?b.message:String(b)}}finally{this.#T.delete(c)}let l=!d.ok&&s==="revert-all"&&(d.reverted??0)>0;if(d.ok?this.#f.delete(a):this.#f.set(a,(l?"Undid some, then stopped":{revert:"Couldn't undo",keep:"Couldn't keep","revert-all":"Couldn't undo all"}[s])+`: ${d.reason}`),this.#H(),!d.ok&&!l){let b=s==="revert-all"?{kind:s,reason:d.reason}:{kind:s,id:o,reason:d.reason};this.dispatchEvent(new CustomEvent("ashi-review-refused",{detail:b,bubbles:!0,composed:!0}))}}refresh(){this.#H()}#_(e){this.dispatchEvent(new CustomEvent("ashi-review-goto",{detail:{id:e},bubbles:!0,composed:!0,cancelable:!0}))}#z(e){let t=this.#e.get(e)?.li;if(!t)return;let r=matchMedia("(prefers-reduced-motion: reduce)").matches,i=getComputedStyle(this.#v).position==="sticky"?this.#v.getBoundingClientRect().height:0,o=t.getBoundingClientRect().top-this.#h.getBoundingClientRect().top;this.#h.scrollTo({top:this.#h.scrollTop+o-i-8,behavior:r?"auto":"smooth"}),t.focus({preventScroll:!0})}#P(e){let t=h("li","item");t.dataset.id=e,t.tabIndex=-1,t.part.add("item");let r=h("span","lead");t.addEventListener("focusout",H=>{H.target===t&&x(r,"")});let i=h("div","body"),o=h("bdi","what"),s=h("div","diff"),a=h("bdi","before");a.part.add("before");let c=h("span","arrow","\u2192");c.setAttribute("aria-hidden","true");let d=h("bdi","after");d.part.add("after"),s.append(a,c,d);let l=h("bdi","reason"),b=h("div","error"),g=h("span","badge");i.append(o,s,l,b,g);let p=h("div","actions");p.part.add("action");let v=h("span","note"),L=h("button","","Keep");L.dataset.act="keep",L.dataset.id=e;let A=h("button","","Undo");A.dataset.act="undo",A.dataset.id=e;let C=h("button");C.dataset.act="goto",C.dataset.id=e;let M=h("a");return p.append(v,L,A,C,M),t.append(r,i,p),{li:t,lead:r,what:o,diff:s,before:a,arrow:c,after:d,reason:l,error:b,badge:g,note:v,keep:L,undo:A,goto:C,link:M}}#F(){let e=h("li","step");e.part.add("reads");let t=h("span","dots");t.setAttribute("aria-hidden","true");let r=h("bdi","words");return e.append(r,t),{li:e,words:r,dots:t}}#U(e){let t=h("li"),r=h("span","pin-glyph");r.part.add("pin-glyph"),r.setAttribute("aria-hidden","true");let i=h("button","pin-entry");i.type="button",i.dataset.act="pin",i.dataset.id=e;let o=h("span","tag");return t.append(r,i,o),{li:t,glyph:r,button:i,tag:o}}#J(e){let t=[];for(let r of e){let i=t.at(-1);r.risk!=="read"?t.push({kind:"record",record:r}):i?.kind==="reads"?i.reads.push(r):t.push({kind:"reads",reads:[r]})}return t}#H(){let e=this.#n,t=this.#r,r=e?.batch??null;V(this.#t,this,"running",!!r?.running);let i=this.#i.activeElement,o=i?.closest("li[data-id]"),s=i?.dataset.act,a=s==="keep"?this.#I():(s==="undo"||s==="undo-all")&&this.#M();if(i&&a&&(s!=="undo-all"&&o?o.focus({preventScroll:!0}):this.#c.focus({preventScroll:!0}),i=this.#i.activeElement,o=i?.closest("li[data-id]")),clearTimeout(this.#E),!e||!r){V(this.#t,this,"has-flagged",!1);for(let u of this.#e.values())u.li.remove();for(let u of this.#m.values())u.li.remove();for(let u of this.#s.values())u.li.remove();this.#e.clear(),this.#m.clear(),this.#s.clear(),this.#l=null,x(this.#c,"Nothing changed yet"),y(this.#y,!1),y(this.#b,!1),this.#B(null,null);for(let u of[this.#C,this.#g,this.#A])y(u,!1);return}r.id!==this.#l&&(this.#l=r.id,this.#f.clear());let c=e.current(),d=c.filter(u=>u.risk!=="read"),l=e.summary(),b=u=>u.risk==="reversible"&&!!u.flag&&!u.reviewed&&(u.status==="applied"||u.status==="reverting"),g=(u,m)=>u.seq-m.seq,p=d.filter(b),L=[...d.filter(u=>u.risk==="irreversible"&&(u.status==="pending"||u.status==="failed")).sort(g),...p.sort(g)];V(this.#t,this,"has-flagged",p.length>0),x(this.#y,r.intent??""),y(this.#y,!!r.intent),x(this.#c,An(t,l,r));let A=$n(l);x(this.#b,A),y(this.#b,!!A),this.#B(r,l);let C=Date.now(),M=new Map;for(let u of d)M.set(u.summary,(M.get(u.summary)??0)+1);let H=new Map,j=new Map(d.map(u=>{if(M.get(u.summary)<2)return[u.id,u.summary];let m=(H.get(u.summary)??0)+1;return H.set(u.summary,m),[u.id,`${u.summary} (${m})`]})),W=new Set,X=new Set,K=this.#L.firstElementChild,q=u=>{u!==K&&Et(this.#L,u,K),K=u.nextElementSibling};for(let u of this.#J(c))if(u.kind==="record"){let m=u.record;W.add(m.id);let w=this.#e.get(m.id);w||(w=this.#P(m.id),this.#e.set(m.id,w)),this.#G(w,m,j.get(m.id),l,b(m),C,d),q(w.li)}else{let m=u.reads[0].id;X.add(m);let w=this.#m.get(m);w||(w=this.#F(),this.#m.set(m,w)),x(w.words,`Looked around ${be(u.reads.length,"time","times")}`);let z=Math.min(u.reads.length,Ln);w.dots.childElementCount!==z&&w.dots.replaceChildren(...Array.from({length:z},()=>h("i"))),q(w.li)}r.running?q(this.#S):this.#S.isConnected&&this.#S.remove();for(let[u,m]of this.#e)W.has(u)||(m.li.remove(),this.#e.delete(u));for(let[u,m]of this.#m)X.has(u)||(m.li.remove(),this.#m.delete(u));y(this.#g,this.#L.childElementCount>0),this.#W(L);let f=d.filter(u=>u.status==="applied"&&u.batch===r.id),T=[...f].reverse().findIndex(u=>Tt(u,C)),I=T===-1?f.length:T,_=!r.running&&I>0,N=Math.min(...f.map(u=>u.reversibleUntil??1/0).filter(u=>u>=C));Number.isFinite(N)&&(this.#E=setTimeout(()=>this.#H(),Math.min(N-C+1,Rn)));let oe=this.#M();oe&&this.#o.isConnected?this.#o.remove():!oe&&!this.#o.isConnected&&this.#A.append(this.#o);let S=this.getAttribute("review-href");S&&(this.#$.getAttribute("href")!==S&&this.#$.setAttribute("href",S),x(this.#$,re(t?.siteLink,"Review and undo on the site",r,!0,l))),y(this.#$,!!S),y(this.#A,_||!!S);let $=l.final?re(t?.finalNote,"These changes are final.",r,!1):re(t?.reversibleNote,"You can undo any of these.",r,!1);x(this.#u,$),y(this.#u,_&&!oe&&!!$),y(this.#o,_&&!l.final&&I>1),x(this.#k,this.#f.get("undo-all")??""),y(this.#k,this.#f.has("undo-all")),ce(this.#o,`Undo all ${be(I,"change","changes")}`),this.#K(i,o)}#W(e){let t=new Set,r=this.#p.firstElementChild;for(let i of e){t.add(i.id);let o=this.#s.get(i.id);o||(o=this.#U(i.id),this.#s.set(i.id,o));let s=i.risk==="irreversible",a=this.#r?.pinned?.(i)||i.summary;x(o.button,a),o.glyph.classList.toggle("gate",s),o.glyph.part.toggle("pin-gate",s),x(o.tag,s?i.status==="failed"?"Didn't go through":"Waiting for you":""),y(o.tag,s),o.li!==r&&Et(this.#p,o.li,r),r=o.li.nextElementSibling}for(let[i,o]of this.#s)t.has(i)||(o.li.remove(),this.#s.delete(i));y(this.#C,e.length>0)}#B(e,t){let r=!!e&&this.hasAttribute("collapsible")&&this.hasAttribute("folded");if(this.#h.classList.toggle("folded",r),!e||!t||!this.hasAttribute("collapsible")){y(this.#a,!1);return}y(this.#a,!0);let i=Ct(t),o=`${e.actor.name}'s changes${i?`: ${i}`:""}`;x(this.#w,o),ce(this.#a,o),this.#a.setAttribute("aria-expanded",String(!r))}#K(e,t){if(!e)return;if(e.isConnected&&e.checkVisibility()){this.#i.activeElement!==e&&e.focus({preventScroll:!0});return}this.#Y(e,t)&&(t?.isConnected?(this.#V(t,e.dataset.act),t.focus({preventScroll:!0})):this.#c.focus({preventScroll:!0}))}#V(e,t){let r=e.dataset.id,i=t==="undo"?"revert":t==="keep"?"keep":null,o=r?this.#n?.current().find(c=>c.id===r):void 0,s=r?this.#e.get(r):void 0;if(!i||!o||!s)return;let a=We(this.#r,i,o,{kind:i,record:o});x(s.lead,a)}#Y(e,t){if(!e)return!1;for(let r of this.#T)if(r.control===e||(r.row==="undo-all"?e===this.#o:t?.dataset.id===r.row))return!0;return!1}#M(){return this.getAttribute("actions")==="none"}#I(){return this.#M()||this.getAttribute("actions")==="undo"}#G(e,t,r,i,o,s,a){let c=this.#r,d=this.#n?.batch??null,l=this.getAttribute("surface")==="harness",b=t.risk==="irreversible";l&&e.goto.isConnected?e.goto.remove():!l&&!e.goto.isConnected&&e.link.before(e.goto);let g=this.#M(),p=this.#I();p&&e.keep.isConnected?e.keep.remove():!p&&!e.keep.isConnected&&e.note.after(e.keep),g&&e.undo.isConnected?e.undo.remove():!g&&!e.undo.isConnected&&(e.keep.isConnected?e.keep:e.note).after(e.undo);let v=i.final&&t.batch===this.#l||Tt(t,s),L=b?"gate":t.status==="reverted"?"reverted":o?"flagged":t.reviewed?"kept":"",A=L?`item ${L}`:"item";e.li.className!==A&&(e.li.className=A),e.li.part.toggle("item-flagged",o),e.li.part.toggle("item-gate",b);let C=!L&&(t.status==="applied"||t.status==="reverting"),M=t.action.replace(/[^\w-]/g,"-");e.li.part.toggle(`change-${M}`,C),e.li.dataset.status=t.status,x(e.what,r),x(e.before,t.beforeText??""),x(e.after,t.afterText??""),y(e.before,!!t.beforeText),y(e.arrow,!!t.beforeText&&!!t.afterText),y(e.after,!!t.afterText),y(e.diff,!!(t.beforeText||t.afterText)),x(e.reason,t.flag?.reason??""),y(e.reason,o&&!!t.flag),t.status!=="applied"&&this.#f.delete(t.id),x(e.error,this.#f.get(t.id)??""),y(e.error,this.#f.has(t.id));let H=b?[t.status==="pending"||t.status==="failed"?"Needs you. Can't be undone.":"Can't be undone.",t.batch===this.#l?"":"From an earlier visit."].filter(Boolean).join(" "):t.status==="reverted"?"Undone":o?"Check this":t.reviewed?"You kept this":"";x(e.badge,H),y(e.badge,!!H);let j="",W=!1,X=!1,K=!1,q=!1;if(b)if(t.status==="pending"||t.status==="failed"){j=(t.status==="failed"&&t.error?`It didn't go through: ${t.error}. `:"")+re(c?.gateNote,"Only you can do this.",d,!1);let f=On(this.getAttribute("confirm-href"),t.id);l?q=!!f:K=!0,q&&e.link.getAttribute("href")!==f&&e.link.setAttribute("href",f)}else j={confirming:"Checking\u2026",confirmed:"Confirmed.",expired:"This expired before it was confirmed."}[t.status]??(t.declinedBy==="cascade"?"Cancelled because you undid a change it needed.":re(c?.declinedNote,"You declined this.",d,!1,t,a));else t.status==="applied"?(v?j="Can't be undone now":X=!g,W=o&&!p):t.status==="reverting"&&(j="Undoing\u2026");if(x(e.note,j),y(e.note,!!j),y(e.keep,W),y(e.undo,X),y(e.goto,K),y(e.link,q),W&&ce(e.keep,`Keep: ${r}`),X&&ce(e.undo,`Undo: ${r}`),K){let f=re(c?.gotoLabel,"Review and confirm",d,!0);x(e.goto,f),ce(e.goto,`${f}: ${r}`)}if(q){let f=re(c?.harnessLink,"Confirm on the site",d,!0);x(e.link,f),ce(e.link,`${f}: ${r}`)}}};var Bn=String.raw,In=Bn`
  @layer ashiato {
    ashi-mark {
      display: block;
      position: relative;
      border-inline-start: 3px solid transparent;
      padding-inline: 10px;
      border-start-end-radius: calc(var(--ashi-radius, 6px) - 2px);
      border-end-end-radius: calc(var(--ashi-radius, 6px) - 2px);
      transition:
        background-color 0.3s,
        border-color 0.3s;
    }
    ashi-mark:is(:state(agent-applied), [data-state-agent-applied]) {
      border-inline-start-color: var(--ashi-agent-ink, #339c63);
      background: var(--ashi-agent-wash, #eef7f1);
    }
    ashi-mark:is(:state(agent-flagged), [data-state-agent-flagged]) {
      border-inline-start: 4px double var(--ashi-flag-ink, #a8830f);
      background: var(--ashi-flag-wash, #f8f4e3);
    }
    ashi-mark:is(:state(agent-active), [data-state-agent-active]) {
      outline: 2px dashed var(--ashi-agent-ink, #339c63);
      outline-offset: 2px;
    }
    ashi-mark:is(:state(reviewed), [data-state-reviewed]) {
      background: transparent;
    }
    ashi-mark > .ashi-mark-badge {
      display: inline-flex;
      gap: 6px;
      align-items: center;
      margin-top: 2px;
      padding: 2px 8px;
      border: 1px solid transparent;
      border-radius: calc(var(--ashi-radius, 6px) - 2px);
      font-family: var(--ashi-font, system-ui, -apple-system, "Segoe UI", sans-serif);
      font-size: 12px;
      font-weight: 500;
      line-height: 1.3;
      background: var(--ashi-agent-ink, #339c63);
      color: var(--ashi-on-ink, #0e1314);
    }
    ashi-mark > .ashi-mark-badge::before {
      content: "";
      width: 8px;
      height: 8px;
      border: 1.5px solid currentColor;
      border-radius: 50%;
    }
    ashi-mark:is(:state(agent-flagged), [data-state-agent-flagged]) > .ashi-mark-badge {
      background: var(--ashi-flag-ink, #a8830f);
    }
    ashi-mark:is(:state(agent-flagged), [data-state-agent-flagged]) > .ashi-mark-badge::before {
      border-radius: 0;
      transform: rotate(45deg);
    }
    ashi-mark:is(:state(reviewed), [data-state-reviewed]) > .ashi-mark-badge {
      background: transparent;
      color: var(--ashi-muted, #54625f);
      border-color: var(--ashi-muted, #54625f);
    }
    ashi-announcer > .ashi-announcer-region {
      position: absolute;
      width: 1px;
      height: 1px;
      margin: -1px;
      padding: 0;
      border: 0;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    @media (prefers-reduced-motion: reduce) {
      ashi-mark {
        transition: none;
      }
    }
  }
`,St=!1;function Rt(n=document){if(St)return;St=!0;let e=new CSSStyleSheet;e.replaceSync(In),n.adoptedStyleSheets=[...n.adoptedStyleSheets,e]}function Nn(n=customElements){n.get("ashi-mark")||n.define("ashi-mark",Be),n.get("ashi-announcer")||n.define("ashi-announcer",Oe),n.get("ashi-review")||n.define("ashi-review",Ne),Rt()}Nn();var Dn="Applied, can be undone.",jn="Waiting for the person to confirm on the site. Do not report this as done.",qn="Nothing was changed.",_n="The read failed.",zn="Read. Nothing was changed.",Pn="The change was applied anyway; the person can undo it.",Lt="This tool is no longer offered on this page.",ve=n=>n instanceof Error?n.message:String(n),At=n=>typeof n=="string"?n:JSON.stringify(n)??"",Fn=n=>typeof n=="object"&&n!==null&&!Array.isArray(n);function $t(n){if(n==null)return{content:[],isError:!1};if(typeof n=="object"&&Array.isArray(n.content)){let e=n,r={content:e.content.map(i=>{let o=i;return o?.type==="text"&&typeof o.text=="string"?{type:"text",text:o.text}:{type:"text",text:At(i)}}),isError:e.isError===!0};return Fn(e.structuredContent)&&(r.structuredContent=e.structuredContent),r}return{content:[{type:"text",text:At(n)}],isError:!1}}var le=(...n)=>n.filter(Boolean).map(e=>({type:"text",text:e})),ye=n=>({content:le(n,qn),isError:!0});function Ht(n,e){return e.structuredContent&&(n.structuredContent=e.structuredContent),e.isError&&(n.isError=!0),n}function Un(){let n=globalThis,e=n.document?.modelContext??n.navigator?.modelContext;return typeof e?.registerTool=="function"?e:void 0}var Mt={read:0,reversible:1,irreversible:2};function Jn(n,e,t,r){if(t?.readOnlyHint===!0&&(t.destructiveHint===!0||t.consequentialHint===!0)){let s=t.consequentialHint===!0?"consequentialHint":"destructiveHint";throw new Error(`Tool "${n}": readOnlyHint: true contradicts ${s}: true. Fix the annotations.`)}if(e===void 0){if(!(!!t&&(t.readOnlyHint!==void 0||t.destructiveHint!==void 0||t.consequentialHint!==void 0)))throw new Error(`Tool "${n}" needs a risk, or annotations that imply one (readOnlyHint, destructiveHint, consequentialHint)`);if(t.readOnlyHint===!0)e="read";else return t.destructiveHint===!1&&t.consequentialHint!==!0&&r?"reversible":"irreversible"}if(e==="read"&&t?.destructiveHint!==void 0)throw new Error(`Tool "${n}": risk "read" would lower destructiveHint: ${t.destructiveHint}, which only a tool that changes things carries. Fix the risk or the annotations.`);let i=t?.consequentialHint===!0?"consequentialHint: true":t?.readOnlyHint===!1?"readOnlyHint: false":void 0,o=t?.consequentialHint===!0?"irreversible":i?"reversible":void 0;if(i&&o&&Mt[e]<Mt[o])throw new Error(`Tool "${n}": risk "${e}" would lower ${i}. Fix the risk or the annotations.`);return e}function Wn(n,e){if(n==="read")return{...e,readOnlyHint:!0};let t={...e};return t.readOnlyHint&&(t.readOnlyHint=!1),n==="irreversible"&&Object.assign(t,{consequentialHint:!0,destructiveHint:!0}),t}function Ot(n,e={}){let t=e.actor??{kind:"agent",name:"Browser agent",via:"webmcp"},r=e.intent??"Agent session",i=e.idleMs??45e3,o=[],s=new Set,a=null,c=0,d,l=0,b=()=>{l++};n.addEventListener("active",b);let g,p=!1,v=()=>{p=!0,clearTimeout(d),n.removeEventListener("active",b)},L=()=>{let f=n.batch;return!!f?.running&&f.id===a},A=()=>{c++,clearTimeout(d),n.batch?.running||(a=n.startBatch(r,t).id)},C=[],M=()=>{if(c--,c>0)return;let f=C;C=[],f.forEach(T=>T()),L()&&H()},H=()=>{clearTimeout(d),d=setTimeout(()=>{L()&&c===0&&n.endBatch()},i)},j=()=>{let f=n.batch;return p||!f?.running||f.actor.kind!==t.kind||f.actor.name!==t.name||f.actor.via!==t.via?!1:(a=f.id,c===0&&H(),!0)},W=f=>{if(s.has(f.name))throw new Error(`Tool "${f.name}" is already wrapped`);return s.add(f.name),o.push(f),f};function X(f,T){if(s.has(f.name))throw new Error(`Tool "${f.name}" is already wrapped`);let I=T.action??f.name,_=Jn(f.name,T.risk,f.annotations,!!T.revert);n.register(I,{risk:_,creates:T.creates,revert:T.revert,undoForMs:T.undoForMs,canRevert:T.canRevert,apply:async $=>{let u=$.status==="applied"?g:void 0;g=void 0;let m=await f.execute($.after,{...u?.options,record:$});u&&(u.result=m)}});let N=async($,u)=>{if(p)return ye(Lt);let m,w;try{if(m=T.describe($),w=T.after?T.after($):$??null,!m||typeof m.summary!="string"||!m.target)throw new Error("This call could not be described.")}catch(se){return ye(ve(se))}let z={action:I,target:m.target,after:w,summary:m.summary};m.before!==void 0&&(z.before=m.before),m.beforeText!==void 0&&(z.beforeText=m.beforeText),m.afterText!==void 0&&(z.afterText=m.afterText),m.flag&&(z.flag=m.flag),m.expiresAt!==void 0&&(z.expiresAt=m.expiresAt),m.refs&&(z.refs=m.refs);let an={id:m.target.id,label:m.target.label};try{A()}catch(se){return c--,ye(ve(se))}n.setActive(an);let dn=l;try{let se={options:u},ht;g=se;try{ht=n.record(z)}finally{g=void 0}let Te;try{Te=await ht}catch(P){return ye(ve(P))}if(Te.status==="done"){let P;try{P=$t(await f.execute(w,{...u,record:Te}))}catch(cn){return{content:le(ve(cn),_n),isError:!0}}return Ht({content:P.content.length?P.content:le(zn)},P)}if(Te.status==="applied"){let P=$t(se.result);return Ht({content:[...P.content,...le(P.isError?Pn:Dn)]},P)}return{content:le(jn)}}finally{l===dn&&n.setActive(null),M()}},oe=Wn(_,f.annotations),S={name:f.name,description:f.description,annotations:oe,execute:N};return f.title!==void 0&&(S.title=f.title),f.inputSchema!==void 0&&(S.inputSchema=f.inputSchema),f.outputSchema!==void 0&&(S.outputSchema=f.outputSchema),W(Object.freeze(S))}function K(f){return W(Object.freeze({...f,inputSchema:{type:"object",properties:{}},annotations:{readOnlyHint:!0},execute:async()=>p?ye(Lt):(c>0&&await new Promise(T=>C.push(T)),L()&&(clearTimeout(d),n.endBatch()),{content:le(n.toAgentText())})}))}async function q(f,T={}){let I={registered:[],failed:[]},_=Un(),{signal:N}=T;return N?.aborted?(v(),I):(N?.addEventListener("abort",v,{once:!0}),_&&(await Promise.allSettled(f.map(async S=>{let $=await _.registerTool(S,N?{signal:N}:void 0);if(I.registered.push(S.name),!N)return;let u=()=>{try{typeof $?.unregister=="function"?$.unregister():_.unregisterTool?.(S.name)}catch{}};N.aborted?u():N.addEventListener("abort",u,{once:!0})}))).forEach((S,$)=>{if(S.status==="fulfilled"||S.reason?.name==="AbortError")return;let m=f[$].name,w=ve(S.reason);I.failed.push({name:m,reason:w}),console.warn(`@ashiato/webmcp: could not register tool "${m}": ${w}`)}),I)}return Object.freeze({wrapTool:X,finishTool:K,register:q,resume:j,get tools(){return o.slice()}})}function E(n){return Object(n)===n&&!Array.isArray(n)}function F(n){return String(n)===n}function Ke(n){return Number.isInteger(n)}function Bt(n){return Number.isFinite(n)}function U(n,e){let t=n;for(let r of e.split("."))t=E(t)?t[r]:void 0;return t}function De(n){return Array.isArray(n)&&n.every(e=>E(e)&&F(e.id)&&F(e.merchandiseId)&&Ke(e.quantity)&&F(e.title))}var O=n=>F(n)&&n?n:Bt(n)?String(n):void 0,Dt=n=>Ke(n)&&n>=0?n:void 0;function xe(n){if(Array.isArray(n))return n;if(E(n)){if(Array.isArray(n.nodes))return n.nodes;if(Array.isArray(n.edges))return n.edges.map(e=>E(e)?e.node:void 0)}}function Ye(n){let e=E(n)&&E(n.cart)?n.cart:n;if(!E(e))return null;let t=xe(e.lines)??xe(e.line_items)??xe(e.items);if(!t)return null;let r=[];for(let i of t){if(!E(i))return null;let o=E(i.merchandise)?i.merchandise:E(i.item)?i.item:{},s=E(o.product)?o.product:{},a=O(i.id)??O(i.key),c=O(o.id)??O(i.merchandiseId)??O(i.variant_id),d=Dt(i.quantity);if(!a||!c||d===void 0)return null;let l=O(s.title)??O(o.title)??O(i.title)??O(i.product_title)??"an item";r.push({id:a,merchandiseId:c,quantity:d,title:l})}return r}function Ge(n){if(!E(n))return null;let e=E(n.cart)?n.cart:n,t=xe(e.line_items)??xe(e.lines);if(!t)return null;let r=[];for(let i of t){if(!E(i))return null;let o=E(i.item)?i.item:E(i.merchandise)?i.merchandise:{},s=O(o.id)??O(i.merchandiseId)??O(i.variant_id)??O(i.id),a=Dt(i.quantity)??1;if(!s)return null;r.push({merchandiseId:s,quantity:a})}return r}function B(n){let e=new Map;for(let t of n)t.quantity>0&&e.set(t.merchandiseId,(e.get(t.merchandiseId)??0)+t.quantity);return e}function je(n,e){let t=B(n),r=B(e);if(t.size!==r.size)return!1;for(let[i,o]of t)if(r.get(i)!==o)return!1;return!0}function Y(n,e,t=()=>{}){return e.find(r=>r.merchandiseId===n)?.title??t(n)??`item ${n.split("/").pop()}`}function jt(n,e){let t=B(n);return[...B(e)].flatMap(([r,i])=>(t.get(r)??0)<i?[r]:[])}function qt(n,e,t){let r=B(n);return[...B(e).keys()].filter(i=>!r.has(i)&&!t.has(i))}function _t(n){let e=[],t=/- (.+?) \(id: gid:\/\/shopify\/Product\/\d+, handle: [^,)]+, variant_id: (gid:\/\/shopify\/ProductVariant\/\d+)\)/g;for(let i of n.matchAll(t))e.push([i[2],i[1]]);let r=/^(.+?) has \d+ variants?\./m.exec(n)?.[1];if(r)for(let i of n.matchAll(/- (.+?) \(id: (gid:\/\/shopify\/ProductVariant\/\d+)\)/g))e.push([i[2],i[1]==="Default Title"?r:`${r} \u2013 ${i[1]}`]);return e}function It(n){return n.length<2?n[0]??"":`${n.slice(0,-1).join(", ")} and ${n.at(-1)}`}var Ve=(n,e)=>e>1?`${e} ${n}`:n;function Xe(n,e,t){let r=B(n),i=B(e),o={added:[],removed:[],changed:[]};for(let[s,a]of i){let c=r.get(s);c===void 0?o.added.push([t(s),a]):c!==a&&o.changed.push([t(s),c,a])}for(let[s]of r)i.has(s)||o.removed.push(t(s));return o}function zt(n,e,t=()=>{}){let r=Xe(n,e,s=>Y(s,n,t)),i=[r.added.length,r.removed.length,r.changed.length].filter(Boolean).length,o=r.added.length+r.removed.length+r.changed.length;if(!o)return"No change to your cart";if(i>1)return`Changed ${o} items in your cart`;if(r.changed.length){let[s,a,c]=r.changed[0];return o===1?`Changed ${s} from ${a} to ${c}`:`Changed ${o} items in your cart`}return r.removed.length?o===1?`Removed ${r.removed[0]}`:o===2?`Removed ${It(r.removed)}`:`Removed ${r.removed[0]} and ${o-1} more`:o===1?`Added ${Ve(...r.added[0])}`:o===2?`Added ${It(r.added.map(s=>Ve(...s)))}`:`Added ${r.added[0][0]} and ${o-1} more`}function Qe(n){let e=n.filter(t=>t.quantity>0);return e.length?e.map(t=>Ve(t.title,t.quantity)).join(", "):"Your cart was empty"}function Pt(n,e,t=()=>{}){let r=B(n),i=B(e),o=[...new Set([...r.keys(),...i.keys()])].filter(d=>r.get(d)!==i.get(d));if(!o.length)return null;if(o.length===1)return{};let s=o.every(d=>!r.get(d)),a=o.every(d=>!i.get(d));return o.length===2&&(s||a)?{}:{afterText:o.map(d=>{let l=(i.get(d)??0)-(r.get(d)??0);return`${l>0?"+":"\u2212"}${Math.abs(l)} ${Y(d,n,t)}`}).join(", ")}}function Ft(n,e){let{before:t}=n;if(!t||!e)return`Undid: ${n.summary}.`;let r=Xe(t,e,o=>Y(o,[...e,...t])),i=r.added.length+r.removed.length+r.changed.length;return i===1&&r.added.length?`Took ${r.added[0][0]} out of your cart.`:i===1&&r.removed.length?`${r.removed[0]} is back in your cart.`:`Undid: ${n.summary[0].toLowerCase()}${n.summary.slice(1)}.`}function Ut(n,e){let{before:t}=n;if(!t||!e)return`Kept: ${n.summary}.`;let r=Xe(t,e,o=>Y(o,[...e,...t])),i=[...r.added.map(([o])=>o),...r.removed,...r.changed.map(([o])=>o)];return i.length===1?`Kept ${i[0]}.`:`Kept: ${n.summary}.`}function Ze(n,e){let t=B(e),r=new Set,i=[];for(let o of n){let s=r.has(o.merchandiseId)?0:t.get(o.merchandiseId)??0;r.add(o.merchandiseId),s!==o.quantity&&i.push({id:o.id,quantity:s})}for(let[o,s]of t)r.has(o)||i.push({merchandiseId:o,quantity:s});return i}function Jt(n){let e=[];for(let i of n.matchAll(/^- (.+?) \(id: gid:\/\/shopify\/Product\/\d+, handle: [^,)]+\)/gm))e.push({title:i[1],looked:!1});let t=/^(.+?) has \d+ variants?\./m.exec(n)?.[1],r=[...n.matchAll(/^- .+\(id: gid:\/\/shopify\/ProductVariant\/\d+\).*$/gm)].map(i=>i[0]);return t&&r.length&&r.every(i=>i.endsWith(" - unavailable"))&&e.push({title:t,looked:!0}),e}function Nt(n){return n.replace(/\([^)]*\)/g," ").toLowerCase().split(/[^\p{L}\p{N}]+/u).flatMap(e=>e?[e.length>3&&e.endsWith("s")?e.slice(0,-1):e]:[])}function et(n,e){let t=new Set(Nt(n)),r=Nt(e);return r.length>0&&r.every(i=>t.has(i))}function Wt(n,e,t,r=()=>{}){let i=B(n);return[...B(e).keys()].filter(o=>!i.has(o)&&!t.some(s=>et(s,Y(o,n,r))))}var st=()=>globalThis.Shopify?.actions,G=document.modelContext?.__ashiato??navigator.modelContext?.__ashiato,Kn=new Map([["search_catalog","Searched the store"],["get_cart","Read the cart"],["ask_business","Asked about the store"],["get_ucp_profile","Read the store's agent profile"]]),Vn=new Map([["browse_store",n=>Kt(n,"navigate")&&tt(n,"collection")?"Opened a collection page":"Browsed the store"],["get_product",n=>Kt(n,"catalog.navigate")?"Opened a product page":"Looked at a product"],["show_variant",n=>{if(!tt(n,"catalog.variant_id")&&!tt(n,"catalog.selected_options"))throw new Error("Provide either catalog.variant_id or catalog.selected_options.");return"Opened a product option's page"}],["proceed_to_checkout",()=>{if(ee&&!ee.some(n=>n.quantity>0))throw new Error("Cart is empty. Add items before checking out.");return"Opened checkout"}],["manage_orders",()=>"Opened the order history page"]]),Kt=(n,e)=>U(n,e)===!0,tt=(n,e)=>{let t=U(n,e);return t!=null&&t!==""},Yn=new Set(["create_cart","update_cart","cancel_cart"]),Vt={id:"cart",label:"Cart"},k=new te({stepTimeoutMs:15e3}),Gn=2e4,ze=Ot(k,{actor:{kind:"agent",name:"Your assistant",via:"webmcp"},intent:"",idleMs:Gn}),at=0;function nt(n){return{...n,async execute(...e){ct(),at++;try{return await n.execute(...e)}finally{at--}}}}function Yt(){at===0&&k.batch?.running&&k.endBatch()}var ee=null,ie=new Map,dt="ashiato:shopify:run",Xn=30*6e4,we=new Map,qe;function Qn(){try{let n=JSON.parse(sessionStorage.getItem(dt)??"null");return n&&Date.now()-n.at<Xn&&Array.isArray(n.records)&&Array.isArray(n.afterCart)&&n.records.length?n:null}catch{return null}}function Gt(){let n=k.export({redact:e=>e});try{if(!n.length)return sessionStorage.removeItem(dt);let e=n.flatMap(t=>ie.has(t.id)?[[t.id,ie.get(t.id)]]:[]);sessionStorage.setItem(dt,JSON.stringify({at:Date.now(),records:n,afterCart:e,running:k.batch?.running===!0,names:[...he],missed:J,queries:ke,pins:[...we]}))}catch{}}function ct(){if(qe!==void 0)return;let n=Qn();if(!n||k.current().length||k.batch){qe=null;return}if(n.records.every(e=>fe.has(e.action)))try{k.import(n.records,{running:n.running===!0}),n.running&&ze.resume();for(let[e,t]of n.afterCart)ie.set(e,t);for(let[e,t]of n.names??[])he.has(e)||he.set(e,t);for(let[e,t]of n.pins??[])we.set(e,t);n.running&&(J=n.missed??[],ke=n.queries??[]),document.querySelector("ashi-review")?.refresh?.(),Pe(),qe=n}catch(e){console.warn("[ashiato] Couldn't load the agent's changes from the last page.",e),qe=null}}var lt=new Map,fe=new Map,he=new Map,ue=n=>he.get(n),Z=null,J=[],ke=[];function Xt(n,e,t){try{let r=n==="search_catalog"?U(e,"catalog.query")??U(e,"query"):void 0,i=F(r)?r:void 0;i&&ke.push(i);for(let o of Jt(ut(t)))(o.looked||i&&et(i,o.title))&&!J.includes(o.title)&&J.push(o.title)}catch{}}function _e(n){return n.length<2?n[0]??"":`${n.slice(0,-1).join(", ")} and ${n.at(-1)}`}function ut(n){let e=ft(n);if(F(e))return e;let t=U(e,"content");return Array.isArray(t)?t.map(r=>rn(r)??"").join(`
`):""}function rn(n){let e=U(n,"text");return F(e)?e:void 0}function rt(n){try{for(let[e,t]of _t(ut(n)))he.set(e,t)}catch{}}function ft(n){if(!F(n))return n;try{return JSON.parse(n)}catch{return n}}async function D(){let n=lt.get("get_cart");if(n){let o=ft(await n.execute({},{})),s=Ye(U(o,"structuredContent"));if(s){ee=s;for(let a of s)he.set(a.merchandiseId,a.title);return s}}let e=st();if(!e)throw new Error("Shopify's cart actions aren't ready on this page.");let t=await e.getCart(),r=U(t,"cart");if(r===null||U(r,"totalQuantity")===0)return ee=[],ee;let i=Ye(t);if(!i)throw new Error("Couldn't read the cart.");return ee=i,i}function Qt(n){if(E(n)){if(n.isError===!0){let e=n.content;return(Array.isArray(e)?e.map(r=>rn(r)??"").join(" "):"")||"The store refused the change."}if(Array.isArray(n.userErrors)&&n.userErrors.length)return"The store refused the change."}}function it(n,e,t){let{record:r,...i}=t,o=lt.get(n);if(!o)throw new Error("This tool is no longer offered on this page.");return o.execute(e,i)}function Zn(n,e){if(!ee)throw new Error("The cart hasn't loaded yet. Try again in a moment.");let t=ee.map(c=>({...c})),r=n==="cancel_cart"?[]:Ge(e);if(!r)return{target:Vt,before:t,summary:"Changed your cart",beforeText:Qe(t)};let i=Pt(t,r,ue)??{beforeText:Qe(t)},o={target:Vt,before:t,summary:zt(t,r,ue),...i},s=Z?qt(t,r,Z.asked):[],a=c=>c.map(d=>Y(d,t,ue)).join(", ");if(Z&&s.length)o.flag={reason:`The store couldn't add ${a(Z.missing)}. Your assistant added ${a(s)} instead.`},we.set(o.flag.reason,`${a(s)} in place of ${a(Z.missing)}`);else if(J.length){let c=Wt(t,r,ke,ue).map(l=>Y(l,t,ue)),d=J.length===1;c.length&&(o.flag={reason:`${_e(J)} ${d?"was":"were"} out of stock. Your assistant added ${_e(c)}.`},we.set(o.flag.reason,`${_e(c)} in place of ${_e(J)}`))}return o}function Zt(n){lt.set(n.name,n);let e=fe.get(n.name);if(e)return e;let t={name:n.name,title:n.title,description:n.description,inputSchema:n.inputSchema,outputSchema:n.outputSchema,annotations:n.annotations};try{let r=Kn.get(n.name);if(r!==void 0){let o=ze.wrapTool({...t,async execute(a,c){let d=await it(n.name,a,c);return rt(d),Xt(n.name,a,d),d}},{risk:"read",describe:()=>({target:{id:`shopify:${n.name}`,label:r},summary:r})}),s=nt(o);return fe.set(n.name,s),s}let i=Vn.get(n.name);if(i){let{readOnlyHint:o,...s}=n.annotations??{},a=ze.wrapTool({...t,annotations:s,async execute(d,l){let b=await it(n.name,d,l);return rt(b),Xt(n.name,d,b),b}},{risk:"read",describe:d=>{let l=i(d);return{target:{id:`shopify:${n.name}`,label:l},summary:l}}}),c=nt({...a,annotations:n.annotations??a.annotations});return fe.set(n.name,c),c}if(Yn.has(n.name)){let o=ze.wrapTool({...t,async execute(a,c){let d=c.record.before;if(!De(d))throw new Error("This call could not be described.");if(!je(await D(),d))throw new Error("The cart changed just now. Read it again and retry.");let l=await it(n.name,a,c),b=Qt(ft(l));if(b)throw new Error(b);let g=await D(),p=n.name==="cancel_cart"?[]:Ge(a),v=p?jt(g,p):[];if(v.length){let L=v.map(H=>Y(H,g,ue)).join(", "),A=Ze(g,d),C=st();A.length&&C&&await C.updateCart({lines:A}).catch(()=>{});let M=await D();if(je(M,d))throw Z={missing:v,asked:new Set(p?.map(H=>H.merchandiseId))},new Error(`The store didn't add ${L} (out of stock, or not in that quantity), so the cart was put back as it was. Call again without ${v.length===1?"it":"them"}, or with a substitute.`);return ie.set(c.record.id,M),{content:[{type:"text",text:`${ut(l)}
Not added: ${L}.`}]}}return ie.set(c.record.id,g),c.record.flag&&(Z=null,J=[]),l}},{risk:"reversible",describe:a=>Zn(n.name,a),async canRevert(a){let c=ie.get(a.id);return c?je(await D(),c)||"The cart changed since. Undo the later change first.":"This change can't be undone here."},async revert(a){if(!De(a.before))throw new Error("This change can't be undone here.");let c=Ze(await D(),a.before),d=st();if(c.length&&d){let l=Qt(await d.updateCart({lines:c}));if(l)throw new Error(l)}await D()}}),s=nt(o);return fe.set(n.name,s),s}}catch(r){console.warn(`[ashiato] Couldn't wrap ${n.name}; passing it through.`,r)}return G?.passed.push(n.name),{...n,async execute(...r){let i=await n.execute(...r);return rt(i),i}}}function er(n){return"promise"in n&&n.promise instanceof Promise}function tr(n){console.warn("[ashiato]",n)}var on=(n,e,t)=>`${n} ${n===1?e:t}`,en=n=>De(n.before)?n.before:void 0;function nr(n,e){let t=n.applied?`${e.actor.name} made ${on(n.applied,"change","changes")} to your cart.`:`${e.actor.name} made no changes.`;return n.flagged?`${t} ${n.flagged} ${n.flagged===1?"needs":"need"} a look.`:t}function rr(n,e,t){let r=ie.get(e.id);if(t.kind==="revert-all")return t.failed?`Undid ${on(t.records.length,"change","changes")}.`:"Your cart is back to how it was.";if(n==="revert")return Ft({summary:e.summary,before:en(e)},r);if(n==="keep")return Ut({summary:e.summary,before:en(e)},r)}function ir(n){return(n.flag&&we.get(n.flag.reason))??n.summary}var sn="ashiato:shopify:fold",ot=/(^|\/)cart\/?$/.test(location.pathname);function tn(){try{let n=localStorage.getItem(sn);return n==="open"||n==="folded"?n:null}catch{return null}}function or(){let n=new CSSStyleSheet;n.replaceSync(`
    .ashiato-shopify { overflow: visible; max-block-size: none; inset-block-end: calc(1.5rem + var(--ashiato-shopify-below, 0px)); }
    /* Shopify's own bar at the bottom (see clearShopifyBar) takes that strip; the open panel keeps clear of it too. */
    .ashiato-shopify ashi-review:not([folded])::part(panel) { max-block-size: min(80vh, calc(100vh - var(--ashiato-shopify-below, 0px) - 3rem)); }
    .ashiato-shopify[data-page="cart"] { inset-inline-end: auto; inset-inline-start: 1rem; }
    .ashiato-shopify[data-page="cart"]:has(ashi-review:not([folded])) { max-inline-size: min(360px, calc(100vw - 2rem)); }
    .ashiato-shopify[data-page="cart"] ashi-review:not([folded])::part(panel) { max-block-size: 50vh; }
    /* A theme drawer (Horizon's cart drawer: a non-modal <dialog open> at the inline end) takes that
       side, so the panel moves to the other one (run 8 B). */
    body:has(dialog[open]) .ashiato-shopify { inset-inline-end: auto; inset-inline-start: 1rem; }
    @media (max-width: 749px) {
      /* The cart page's rule above is more specific, so it is named here too (a 375px phone got 343px). */
      .ashiato-shopify:has(ashi-review:not([folded])),
      .ashiato-shopify[data-page="cart"]:has(ashi-review:not([folded])) { inset-inline: 0; inset-block-end: var(--ashiato-shopify-below, 0px); max-inline-size: none; }
      /* A drawer fills a phone: the panel steps aside until it closes. */
      body:has(dialog[open]) .ashiato-shopify { display: none; }
    }
  `),document.adoptedStyleSheets=[...document.adoptedStyleSheets,n],sr()}function sr(){let n=document.documentElement,e=null,t=new ResizeObserver(()=>{let i=e?.isConnected?Math.round(e.getBoundingClientRect().height):0;i?n.style.setProperty("--ashiato-shopify-below",`${i}px`):n.style.removeProperty("--ashiato-shopify-below")}),r=()=>{let i=document.getElementById("PBarNextFrameWrapper");i!==e&&(e&&t.unobserve(e),e=i,e?t.observe(e):n.style.removeProperty("--ashiato-shopify-below"))};r(),new MutationObserver(r).observe(document.body,{childList:!0})}function Pe(){let n=document.querySelector("aside.ashiato-shopify");n&&(n.hidden=!k.batch&&k.current().length===0)}function nn(){let n=document.body;if(n.querySelector("ashi-announcer")||n.append(document.createElement("ashi-announcer")),!n.querySelector("ashi-review")){let e=document.createElement("aside");e.className="ashiato-shopify",e.setAttribute("aria-label","Your assistant's changes");let t=document.createElement("ashi-review");t.setAttribute("collapsible",""),(ot||tn()!=="open")&&t.setAttribute("folded",""),e.dataset.page=ot?"cart":"other",e.append(t),or(),k.addEventListener("batchstart",Pe),k.addEventListener("change",Pe),t.addEventListener("ashi-review-fold",r=>{let{folded:i}=r.detail;try{localStorage.setItem(sn,i?"folded":"open")}catch{}}),k.addEventListener("batchend",()=>{let r=k.summary();!ot&&tn()===null&&(r.flagged||r.pending||r.failed)&&t.removeAttribute("folded")}),e.addEventListener("click",()=>setTimeout(Yt,0)),n.append(e),Pe()}Je(k,{text:{batch:nr,human:rr,working:"{agent} is changing your cart",title:"{agent} changed your cart",pinned:ir}}),k.addEventListener("human",Yt),k.addEventListener("change",Gt),k.addEventListener("batchend",Gt),k.addEventListener("batchend",()=>{Z=null,J=[],ke=[]}),document.addEventListener("shopify:cart:lines-update",e=>{er(e)&&e.promise.then(D,D).catch(()=>{})}),D().catch(()=>{window.addEventListener("load",()=>{D().catch(tr)},{once:!0})})}if(G&&!G.failed){G.wrap=n=>{let e=Zt(n);return ct(),e};for(let n of G.queue.splice(0))try{n.resolve(G.orig(Zt(n.tool),n.options))}catch(e){n.reject(e instanceof Error?e:new Error(String(e)))}ct()}else console.warn("[ashiato] No WebMCP hook on this page: agent changes won't be recorded.");document.readyState==="loading"?document.addEventListener("DOMContentLoaded",nn,{once:!0}):nn();globalThis.ashiato=Object.freeze({seen:()=>[...G?.seen??[]],passed:()=>[...G?.passed??[]],late:()=>[...G?.late??[]],wrapped:()=>[...fe.keys()],records:()=>k.export(),cart:async()=>{try{return await D()}catch(n){return`error: ${n instanceof Error?n.message:String(n)}`}}});})();

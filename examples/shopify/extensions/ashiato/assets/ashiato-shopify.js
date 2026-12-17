"use strict";(()=>{function pt(n){let e=[];return n.applied&&e.push(n.final?`${n.applied} change(s) applied. They are final.`:`${n.applied} change(s) applied; the person can undo any of them.`),n.flagged&&e.push(`${n.flagged} flagged for review.`),n.reverted&&e.push(`${n.reverted} change(s) undone by the person. Do not report them as done.`),n.pending&&e.push(`${n.pending} action(s) waiting for the person to confirm on the site. Do not report this as done.`),n.confirmed&&e.push(`${n.confirmed} action(s) confirmed.`),n.failed&&e.push(`${n.failed} action(s) failed after the person confirmed and did not happen. Do not report them as done.`),n.expired&&e.push(`${n.expired} action(s) expired before the person confirmed. Do not report them as done.`),n.declined&&e.push(`${n.declined} action(s) declined by the person. Do not retry without asking.`),e.length?e.join(" "):"No changes applied."}function ae(n){return n===null||typeof n!="object"?JSON.stringify(n)??"null":Array.isArray(n)?`[${n.map(ae).join(",")}]`:`{${Object.entries(n).filter(([,t])=>t!==void 0).sort(([t],[r])=>t<r?-1:t>r?1:0).map(([t,r])=>`${JSON.stringify(t)}:${ae(r)}`).join(",")}}`}var cr=Object.freeze(["done","applied","reverting","reverted","pending","confirming","confirmed","declined","failed","expired"]),lr=Object.freeze(["revert","keep","confirm","decline","revert-all"]),Se=Object.freeze(["read","reversible","irreversible"]),ur=Object.freeze(["change","batchstart","batchend","human","active"]);function Re(n){return Se.includes(n)}function Ue(...n){return n.reduce((e,t)=>t&&Se.indexOf(t)>Se.indexOf(e)?t:e,"read")}function gt(n){return n.risk==="reversible"&&(n.before===void 0||n.before===null)?"irreversible":n.risk}var ln=["id","batch","seq","intent","action","risk","summary","beforeText","afterText","flag","status","reviewed","at","expiresAt","reversibleUntil","revertedBy","declinedBy","error"];function mt(n){let e=Object.fromEntries(ln.flatMap(t=>n[t]===void 0?[]:[[t,n[t]]]));return{actor:{kind:n.actor.kind,name:n.actor.name,via:n.actor.via},target:{id:n.target.id,label:n.target.label},...e}}var Le=class extends Error{constructor(){super("timed out")}},bt="This action needs the person to verify on the site.",Ae="Another action on this is still running. Try again when it finishes.",vt="This batch is final: an action in it was confirmed",yt="This can no longer be undone.",un="This can't be undone now.",fn=["applied","reverting","pending","confirming","failed"],hn=["pending","confirming","failed"],ge=n=>n instanceof Error?n.message:String(n),E=n=>structuredClone(n),Q=n=>typeof n=="string"&&n.length>0,de=n=>typeof n=="number"&&Number.isFinite(n),pn={read:["done"],reversible:["applied","reverting","reverted"],irreversible:["pending","confirming","confirmed","declined","failed","expired"]};function xt(n){if(!Array.isArray(n))throw new Error("refs must be a list of { kind, id }");return n.map(e=>{let{kind:t,id:r}=e??{};if(!Q(t)||!Q(r))throw new Error("Each of refs needs a non-empty string kind and id");return{kind:t,id:r}})}var te=class extends EventTarget{#e=[];#i=new Set;#n=new Set;#r=new Map;#d=new Map;#t=null;#p=0;#s=new Map;#c=0;#y;#l;#C;#u;#m=!1;constructor(e={}){super(),this.#y=e.now??Date.now,this.#l=e.newId??(()=>crypto.randomUUID()),this.#C=e.verify;let t=e.stepTimeoutMs;if(t!==void 0&&!(Number.isFinite(t)&&t>0))throw new Error("stepTimeoutMs must be a positive number");this.#u=t}get batch(){return this.#t&&E(this.#t)}register(e,t){if(this.#r.has(e))throw new Error(`Action "${e}" is already registered`);if(!Re(t.risk))throw new Error(`Action "${e}" needs a risk: read, reversible or irreversible`);if(t.risk!=="read"&&!t.apply)throw new Error(`Action "${e}" needs apply()`);if(t.risk==="reversible"&&!t.revert)throw new Error(`Action "${e}" is reversible and needs revert()`);if(t.undoForMs!==void 0&&!(de(t.undoForMs)&&t.undoForMs>=0))throw new Error(`Action "${e}": undoForMs must be a number of milliseconds, 0 or more`);this.#r.set(e,Object.freeze({...t}))}import(e,t={}){if(this.#m)throw new Error("import() runs once per ledger");if(this.#e.length||this.#i.size||this.#t?.running)throw new Error("import() needs a ledger with no records and no running batch");if(!Array.isArray(e))throw new Error("import() takes a list of records");let r=new Set,i=new Set,s=e.map(p=>{let f=this.#S(p);if(r.has(f.id)||i.has(f.seq))throw new Error(`Duplicate record id or seq "${f.id}"`);return r.add(f.id),i.add(f.seq),f}).sort((p,f)=>p.seq-f.seq);if(this.#m=!0,!s.length)return;this.#e=s,this.#p=s.at(-1).seq;let o=p=>p.risk==="reversible"?p.seq:(p.confirmedAfterSeq??1/0)+.5;for(let p of s.filter(f=>f.risk==="reversible"||f.status==="confirmed").sort((f,v)=>o(f)-o(v)||f.seq-v.seq))this.#s.set(p.id,++this.#c);let a=s.at(-1),{kind:d,name:c,via:l}=a.actor,b=t.running===!0&&!this.#o(a.batch);this.#t={id:a.batch,intent:a.intent,actor:{kind:d,name:c,via:l},running:b}}#S(e){let t=e??{},r=f=>{throw new Error(`Cannot import record "${String(t.id)}": ${f}`)};(!Q(t.id)||!Q(t.batch)||!Q(t.action))&&r("needs id, batch and action"),Number.isInteger(t.seq)&&t.seq>0||r("needs a positive integer seq");let i=this.#r.get(t.action)??r(`no handler registered for "${t.action}"`);Re(t.risk)||r("unknown risk"),Ue(i.risk,t.risk)!==t.risk&&r(`its risk is lower than the "${t.action}" action's`),t.risk==="reversible"&&(t.before===void 0||!i.revert)&&r("a reversible record needs before and a revert()"),pn[t.risk].includes(t.status)||r(`a ${t.risk} record can't be ${String(t.status)}`),(!Q(t.summary)||!Q(t.target?.id)||typeof t.target?.label!="string")&&r("needs a summary and a target"),(!t.actor||t.actor.kind!=="agent"&&t.actor.kind!=="person"||typeof t.actor.name!="string"||typeof t.actor.via!="string")&&r("needs an actor"),de(t.at)||r("needs at");for(let f of["expiresAt","reversibleUntil"])t[f]!==void 0&&!de(t[f])&&r(`${f} must be a time`);t.confirmedAfterSeq!==void 0&&(t.status!=="confirmed"||!Number.isInteger(t.confirmedAfterSeq)||t.confirmedAfterSeq<1)&&r("confirmedAfterSeq must be a positive integer seq, on a confirmed record");for(let f of["revertedBy","declinedBy"])t[f]!==void 0&&t[f]!=="person"&&t[f]!=="cascade"&&r(`unknown ${f}`);let{kind:s,name:o,via:a,operator:d}=t.actor,c=t.status==="reverting"?"applied":t.status==="confirming"?"failed":t.status,l=[t.reversibleUntil,i.undoForMs===void 0?void 0:t.at+i.undoForMs].filter(de),b=t.risk==="reversible"&&l.length?Math.min(...l):void 0,p=E({id:t.id,batch:t.batch,seq:t.seq,actor:{kind:s,name:o,via:a,operator:d},intent:String(t.intent??""),action:t.action,target:{id:t.target.id,label:t.target.label},before:t.before,after:t.after,risk:t.risk,summary:t.summary,beforeText:t.beforeText,afterText:t.afterText,flag:t.flag&&{reason:String(t.flag.reason)},expiresAt:t.expiresAt,reversibleUntil:b,confirmedAfterSeq:t.confirmedAfterSeq,refs:t.refs===void 0?void 0:xt(t.refs),status:c,reviewed:t.reviewed===!0,at:t.at,revertedBy:t.revertedBy,declinedBy:t.declinedBy,error:t.status==="confirming"?"interrupted":t.error});p.actor.operator===void 0&&delete p.actor.operator;for(let f of Object.keys(p))p[f]===void 0&&delete p[f];return p}startBatch(e,t){this.#t?.running&&this.endBatch();let{kind:r,name:i,via:s}=t;return this.#t={id:this.#l(),intent:e,actor:{kind:r,name:i,via:s},running:!0},this.#w("batchstart",this.#t),E(this.#t)}endBatch(){this.#t?.running&&(this.#t.running=!1,this.#w("batchend",this.#t))}async record(e){let t=this.#t;if(!t?.running)throw new Error("startBatch() before record()");if(this.#o(t.id))throw new Error("This run is final: an action in it was confirmed. startBatch() for a new run.");let r=this.#r.get(e.action);if(!r)throw new Error(`No handler registered for "${e.action}"`);if(e.risk!==void 0&&!Re(e.risk))throw new Error(`Unknown risk "${String(e.risk)}"`);if(e.reversibleUntil!==void 0&&!de(e.reversibleUntil))throw new Error("reversibleUntil must be a time in milliseconds");let i=Ue(r.risk,e.risk),s=gt({risk:i,before:e.before});s==="reversible"&&!r.revert&&(s="irreversible");let o=r.apply;if(s!=="read"&&!o)throw new Error(`Action "${e.action}" has no apply() for a ${s} call`);let a=r.describe?r.describe(E(e)):{summary:e.summary,beforeText:e.beforeText,afterText:e.afterText};if(!a.summary)throw new Error(`Action "${e.action}" needs a summary`);let d=e.refs===void 0?void 0:xt(e.refs),c=this.#l();if(this.#i.has(c)||this.#e.some(v=>v.id===c))throw new Error(`Duplicate record id "${c}"`);let l=this.#y(),b=[e.reversibleUntil,r.undoForMs===void 0?void 0:l+r.undoForMs].filter(de),p=s==="reversible"&&b.length?Math.min(...b):void 0,f=E({id:c,batch:t.id,seq:++this.#p,actor:t.actor,intent:t.intent,action:e.action,target:{id:e.target.id,label:e.target.label},before:e.before,after:e.after,risk:s,summary:a.summary,beforeText:a.beforeText,afterText:a.afterText,flag:e.flag&&{reason:e.flag.reason},expiresAt:e.expiresAt,reversibleUntil:p,refs:d,status:s==="read"?"done":s==="reversible"?"applied":"pending",reviewed:!1,at:l});for(let v of Object.keys(f))f[v]===void 0&&delete f[v];if(s==="reversible"){let v=this.#x("record",[f]);if(!v)throw new Error(this.#M(f.target.id)?`The person is undoing a change to ${f.target.label}. Try again when it finishes.`:"The person is confirming an action in this run. Wait for it to finish.");this.#i.add(c);try{await this.#g(()=>o(E(f)))}finally{this.#i.delete(c),this.#h(v)}}return this.#N(f),s==="reversible"&&this.#s.set(f.id,++this.#c),this.#w("change",f),E(f)}async revert(e){let t=this.#T(e,"revert",["applied"]);if(!t.ok)return t;let r=t.record;if(this.#b(r))return{ok:!1,reason:yt};let i=this.#r.get(r.action),s=this.#L(r,i),o=[r,...s.filter(c=>c.status==="applied")].map(c=>c.batch),a=this.#x("revert",[r,...s],o);if(!a)return{ok:!1,reason:Ae};let d=this.#f(r,s)??(i.current||i.canRevert?await this.#k(r,i):null);if(d!==null)return this.#h(a),{ok:!1,reason:d};this.#v(r,"reverting");try{await this.#g(()=>i.revert(E(r)))}catch(c){return this.#h(a),this.#v(r,"applied"),{ok:!1,reason:`Undo failed: ${ge(c)}`}}return this.#h(a),this.#R(r,s),this.#H({kind:"revert",record:r})}async revertAll(e={}){this.#O();let t=e.batch??this.#t?.id,r=l=>({ok:!1,reason:l,reverted:0});if(t===void 0)return r("Nothing to undo");if(this.#t?.id===t&&this.#t.running)return r("The agent is still working on this run. Try again when it finishes.");if(this.#o(t))return r(vt);let i=this.#e.filter(l=>l.batch===t&&l.status==="applied").reverse().map(l=>({r:l,handler:this.#r.get(l.action),cascade:[]}));if(!i.length)return r("Nothing to undo");for(let l of i)l.cascade=this.#L(l.r,l.handler);let s=i.flatMap(l=>[l.r,...l.cascade]),o=s.filter(l=>l.status==="applied").map(l=>l.batch),a=this.#x("revert",s,o);if(!a)return{ok:!1,reason:Ae,reverted:0};let d=[],c;for(let{r:l,handler:b,cascade:p}of i){if(l.status!=="applied")continue;let f=this.#b(l)?yt:this.#f(l,p)??(b.current||b.canRevert?await this.#k(l,b):null);if(f!==null){c={record:l,reason:f};break}this.#v(l,"reverting");try{await this.#g(()=>b.revert(E(l)))}catch(v){this.#v(l,"applied"),c={record:l,reason:`Undo failed: ${ge(v)}`};break}d.push(...this.#R(l,p).filter(v=>v.status==="reverted"))}return this.#h(a),d.length&&this.#H({kind:"revert-all",batch:t,records:d,...c&&{failed:c}}),c?{ok:!1,reason:c.reason,reverted:d.length}:{ok:!0,reverted:d.length}}#b(e){return e.reversibleUntil!==void 0&&this.#y()>e.reversibleUntil}#f(e,t){let r=new Set(t.flatMap(a=>a.status==="applied"&&!this.#o(a.batch)?[a.id]:[])),i=this.#s.get(e.id)??0,s=this.#e.find(a=>a!==e&&a.target.id===e.target.id&&!r.has(a.id)&&(a.status==="confirming"||(a.status==="applied"||a.status==="reverting"||a.status==="confirmed")&&(this.#s.get(a.id)??0)>i));if(!s)return null;if(s.status==="reverting"||s.status==="confirming")return Ae;let o=s.target.label;return s.status==="confirmed"||this.#o(s.batch)||this.#b(s)?`${o} was changed again later, and that change can't be undone.`:`${o} was changed again later. Undo that change first.`}async#k(e,t){return await this.#a(e,t)??await this.#q(e,t)}async#a(e,t){if(!t.current)return null;try{let r=await this.#g(()=>t.current(E(e)));return ae(r)===ae(e.after)?null:`${e.target.label} has changed since. Undo would overwrite that change, so it was left as it is.`}catch(r){return`Undo refused: ${ge(r)}`}}async#q(e,t){if(!t.canRevert)return null;try{let r=await this.#g(()=>t.canRevert(E(e)));return r===!0?null:Q(r)?r:un}catch(r){return`Undo refused: ${ge(r)}`}}#R(e,t){e.status="reverted",e.revertedBy="person";let r=[e];for(let i of t)i.status==="applied"&&!this.#o(i.batch)?(i.status="reverted",i.revertedBy="cascade",r.push(i)):(i.status==="pending"||i.status==="failed")&&(i.status="declined",i.declinedBy="cascade",this.#d.delete(i.id),r.push(i));for(let i of r)this.#w("change",i);return r}keep(e){let t=this.#T(e,"keep",["applied"]);if(!t.ok)return t;let r=t.record;return r.flag?r.reviewed?{ok:!1,reason:"Already kept"}:(r.reviewed=!0,this.#w("change",r),this.#H({kind:"keep",record:r})):{ok:!1,reason:"Cannot keep a record that is not flagged"}}challenge(e){let t=this.#T(e,"confirm",["pending","failed"]);if(!t.ok)return t;let r=t.record,i={recordId:r.id,nonce:crypto.randomUUID(),content:ae({action:r.action,target:r.target,after:r.after}),...r.expiresAt!==void 0&&{expiresAt:r.expiresAt}};return this.#d.set(r.id,i),{ok:!0,challenge:E(i)}}async confirm(e,t){let r=this.#C;if(!r)return{ok:!1,reason:"No verifier configured: this ledger cannot confirm."};if(!this.#e.some(p=>p.id===e))return{ok:!1,reason:"No such record"};let i=this.#d.get(e);if(this.#d.delete(e),!i)return{ok:!1,reason:bt};let s=this.#T(e,"confirm",["pending","failed"]);if(!s.ok)return s;let o=s.record,a=this.#x("confirm",[o]);if(!a)return{ok:!1,reason:Ae};let d=o.status;this.#v(o,"confirming");let c=!1,l=!1;try{c=await this.#g(()=>r({record:E(o),challenge:E(i),proof:t}))===!0}catch(p){c=!1,l=p instanceof Le}if(!c)return this.#h(a),this.#v(o,d),{ok:!1,reason:l?"Verification timed out. Try again.":bt};if(this.#E(o))return this.#h(a),this.#v(o,"expired"),{ok:!1,reason:"This action expired before it was confirmed."};try{await this.#g(()=>this.#r.get(o.action).apply(E(o)))}catch(p){return this.#A(o,a,p)}this.#h(a),o.status="confirmed",o.confirmedAfterSeq=Math.max(...this.#e.map(p=>p.seq)),this.#s.set(o.id,++this.#c),delete o.error,this.#w("change",o);let b=this.#H({kind:"confirm",record:o});return this.#t?.id===o.batch&&this.endBatch(),b}decline(e){let t=this.#T(e,"decline",["pending","failed"]);if(!t.ok)return t;let r=t.record;return r.declinedBy="person",this.#d.delete(e),this.#v(r,"declined"),this.#H({kind:"decline",record:r})}get(e){let t=this.#e.find(r=>r.id===e);return t&&E(t)}current(){return this.#$().map(E)}summary(){let e=this.#$(),t=r=>e.filter(i=>i.status===r).length;return{applied:t("applied"),reverted:t("reverted"),flagged:e.filter(r=>r.flag&&!r.reviewed&&(r.status==="applied"||r.status==="pending")).length,reads:e.filter(r=>r.risk==="read").length,pending:t("pending")+t("confirming"),confirmed:t("confirmed"),declined:t("declined"),failed:t("failed"),expired:t("expired"),total:e.filter(r=>r.risk==="reversible").length,final:this.#t?this.#o(this.#t.id):!1}}toAgentText(){return pt(this.summary())}export(e={}){let t=e.redact??mt;return(e.batch?this.#e.filter(i=>i.batch===e.batch):this.#$()).map(i=>t(E(i)))}setActive(e){this.#w("active",e)}#$(){this.#O();let e=this.#t?.id;return this.#e.filter(t=>t.batch===e||hn.includes(t.status))}#T(e,t,r){this.#O();let i=this.#e.find(s=>s.id===e);return i?t==="revert"&&this.#o(i.batch)?{ok:!1,reason:vt}:r.includes(i.status)?{ok:!0,record:i}:{ok:!1,reason:`Cannot ${t} a record that is ${i.status}`}:{ok:!1,reason:"No such record"}}#A(e,t,r){return this.#h(t),e.error=ge(r),this.#v(e,"failed"),{ok:!1,reason:`The action failed: ${e.error}`}}async#g(e){let t=(async()=>e())(),r=this.#u;if(r===void 0)return t;let i,s=new Promise((o,a)=>{i=setTimeout(()=>a(new Le),r)});try{return await Promise.race([t,s])}finally{clearTimeout(i)}}#L(e,t){return t.creates?this.#e.filter(r=>r.seq>e.seq&&r.target.id===e.target.id&&fn.includes(r.status)):[]}#x(e,t,r=t.map(i=>i.batch)){let i={kind:e,records:new Set(t.map(o=>o.id)),batches:new Set(r),targets:new Set(t.map(o=>o.target.id))},s=(o,a)=>o.kind==="confirm"&&a.kind!=="confirm"&&[...o.batches].some(d=>a.batches.has(d));for(let o of this.#n){let a=(i.kind==="revert"||o.kind==="revert")&&[...i.targets].some(d=>o.targets.has(d));if([...i.records].some(d=>o.records.has(d))||s(i,o)||s(o,i)||a)return null}return this.#n.add(i),i}#M(e){return[...this.#n].some(t=>t.kind==="revert"&&t.targets.has(e))}#h(e){this.#n.delete(e)}#o(e){return this.#e.some(t=>t.batch===e&&t.status==="confirmed")}#E(e){return e.expiresAt!==void 0&&this.#y()>e.expiresAt}#O(){for(let e of this.#e)(e.status==="pending"||e.status==="failed")&&this.#E(e)&&(this.#d.delete(e.id),this.#v(e,"expired"))}#N(e){let t=this.#e.findIndex(r=>r.seq>e.seq);t===-1?this.#e.push(e):this.#e.splice(t,0,e)}#v(e,t){e.status=t,this.#w("change",e)}#H(e){return this.#w("human",e),{ok:!0}}#w(e,t){this.dispatchEvent(new CustomEvent(e,{detail:E(t)}))}};var He=(n,e)=>n.replaceAll("{agent}",()=>e?.actor.name??"the agent");function ce(n,e,...t){if(n!==void 0)return typeof n=="string"?He(n,e):n(...t)}var wt="default",me=new Map,$e=new EventTarget;function Je(n,e={}){let t=e.name??wt;me.get(t)?.off();let r=s=>{i.active=s.detail??null},i={source:n,ledger:n instanceof te?n:null,options:Object.freeze({...e}),active:null,off:()=>n.removeEventListener("active",r)};return n.addEventListener("active",r),me.set(t,i),$e.dispatchEvent(new CustomEvent("swap",{detail:t})),()=>{me.get(t)===i&&(i.off(),me.delete(t),$e.dispatchEvent(new CustomEvent("swap",{detail:t})))}}var Me=n=>n.getAttribute("ledger")||wt;function ne(n,e,t){let r=Me(n),i,s=d=>{i&&t(i,d)},o=()=>{for(let d of e)i?.source.removeEventListener(d,s);i=me.get(r);for(let d of e)i?.source.addEventListener(d,s);t(i??null)},a=d=>{d.detail===r&&o()};return $e.addEventListener("swap",a),o(),()=>{$e.removeEventListener("swap",a);for(let d of e)i?.source.removeEventListener(d,s);i=void 0}}var gn=["batchend","human"],mn="ashi-announcer-region",bn=700,ve=(n,e,t)=>n===1?e:t;function vn(n,e){let t=[n.applied?`${e.actor.name} made ${n.applied} ${ve(n.applied,"change","changes")}.`:`${e.actor.name} made no changes.`];return n.flagged&&t.push(`${n.flagged} ${ve(n.flagged,"needs","need")} a look.`),n.pending&&t.push(`${n.pending} ${ve(n.pending,"action is","actions are")} waiting for you to confirm.`),n.failed&&t.push(`${n.failed} ${ve(n.failed,"action","actions")} didn't go through.`),t.join(" ")}function We(n,e,t,r){return n?.human?.(e,t,r)??yn(e,t,r)}function yn(n,e,t){if(t?.kind==="revert-all"){let i=t.records.length,s=t.failed?` Couldn't undo ${t.failed.record.summary}.`:"";return`Undid ${i} ${ve(i,"change","changes")}.${s}`}return n==="revert-all"?"Undone: all changes.":`${{revert:"Undone",keep:"Kept",confirm:"Confirmed",decline:"Declined"}[n]}: ${e.summary}.`}function xn(n,e,t){if(n==="revert-all")return`Undo all didn't run: ${e}`;let r=n==="revert"?"Couldn't undo":"Couldn't keep";return t?`${r}: ${t.summary}. ${e}`:`${r}. ${e}`}var wn=600,kn=2e3,Tn="[aria-live]:not([aria-live=off]), [role=status], [role=alert], [role=log]",be=new Map,Oe=new Set,Ie=class extends HTMLElement{static observedAttributes=["politeness","ledger"];#e=null;#i;#n=null;#r=[];#d=-1/0;#t=null;#p;#s=!1;#c=null;connectedCallback(){this.#c=this.ownerDocument,this.#c.addEventListener("ashi-review-refused",this.#u),this.#t=new MutationObserver(e=>{for(let t of e){let i=(t.target instanceof Element?t.target:t.target.parentElement)?.closest(Tn);if(i&&!this.contains(i)){this.#d=performance.now();return}}}),this.#t.observe(this.#c.documentElement,{subtree:!0,childList:!0,characterData:!0}),this.#C()}disconnectedCallback(){this.#c?.removeEventListener("ashi-review-refused",this.#u),this.#c=null,this.#t?.disconnect(),this.#t=null,this.#i?.(),this.#i=void 0,this.#b(),this.#n?.remove(),this.#n=null,this.#e=null,clearTimeout(this.#p),this.#s=!1,this.#r=[]}attributeChangedCallback(e){this.isConnected&&(e==="ledger"?this.#C():this.#f())}say(e){this.#l({message:e})}#y(e){this.#l({message:e,person:performance.now()})}#l(e){!e.message||!this.#m()||(this.#r.push(e),this.#a())}#C(){this.#i?.(),this.#i=ne(this,gn,(e,t)=>{if(!t){this.#b(),this.#e=e,this.#S();return}if(!(!e||!this.#m()))if(t.type==="batchend"){let r=t.detail,i=e.options.text?.batch,s=e.source.summary();this.say(ce(i,r,s,r)??vn(s,r))}else{let r=t.detail,i=r.kind==="revert-all"?r.records[0]:r.record;this.#y(We(e.options.text,r.kind,i,r))}})}#u=e=>{let t=this.#e,r=e.composedPath()[0];if(!t||!(r instanceof Element)||r.localName!=="ashi-review"||Me(r)!==Me(this))return;let i=e.detail,s=i.id===void 0?void 0:t.source.get(i.id);this.#y(xn(i.kind,i.reason,s))};#m(){let e=this.#e?.source;return!e||be.get(e)===this}#S(){let e=this.#e?.source,t=e&&be.get(e);if(e&&t&&t!==this){Oe.add(this),this.#n?.remove(),this.#n=null,console.warn("ashiato: a second <ashi-announcer> for the same ledger stays silent. A page has one live region.");return}e&&be.set(e,this),Oe.delete(this),this.#f()}#b(){Oe.delete(this);let e=this.#e?.source;if(!(!e||be.get(e)!==this)){be.delete(e);for(let t of Oe)if(t.#e?.source===e){t.#S();break}}}#f(){if(!this.#m())return;this.#n||(this.#n=document.createElement("div"),this.#n.className=mn,this.#n.setAttribute("aria-atomic","true"),this.append(this.#n));let e=this.getAttribute("politeness")==="assertive";this.#n.setAttribute("role",e?"alert":"status"),this.#n.setAttribute("aria-live",e?"assertive":"polite")}#k(){let e=Number(this.getAttribute("min-gap-ms"));return Number.isFinite(e)&&e>=0&&this.hasAttribute("min-gap-ms")?e:bn}#a(){if(this.#s||!this.#r.length||!this.#n)return;let e=this.#r[0];if(e.person!==void 0){let s=performance.now(),o=Math.min(this.#d+wn-s,e.person+kn-s);if(o>0){this.#s=!0,this.#p=setTimeout(()=>{this.#s=!1,this.#a()},o);return}}this.#s=!0;let{message:t}=this.#r.shift(),r=this.#n,i=()=>{r.textContent=t,this.dispatchEvent(new CustomEvent("ashi-announce",{detail:t,bubbles:!0,composed:!0}))};r.textContent===t?(r.textContent="",setTimeout(i,20)):i(),this.#p=setTimeout(()=>{this.#s=!1,this.#a()},this.#k())}};function V(n,e,t,r){try{r?n.states.add(t):n.states.delete(t)}catch{}e.toggleAttribute(`data-state-${t}`,r)}var En=["change","active","batchstart","batchend"];var kt="ashi-mark-badge",qe=class extends HTMLElement{static observedAttributes=["target","ledger"];#e=this.attachInternals();#i=null;#n;connectedCallback(){this.#r()}disconnectedCallback(){this.#n?.(),this.#n=void 0}attributeChangedCallback(e){this.isConnected&&(e==="ledger"?this.#r():this.#d())}#r(){this.#n?.(),this.#n=ne(this,En,e=>{this.#i=e,this.#d()})}#d(){let e=this.getAttribute("target"),t=this.#i,r=t&&e?t.source.current().filter(v=>v.target.id===e&&v.risk!=="read"&&v.status==="applied"):[],i=r.length>0,s=r.some(v=>v.flag&&!v.reviewed),o=i&&!s&&r.some(v=>v.flag&&v.reviewed);V(this.#e,this,"agent-applied",i&&!s),V(this.#e,this,"agent-flagged",s),V(this.#e,this,"reviewed",o),V(this.#e,this,"agent-active",!!e&&t?.active?.id===e);let a=this.querySelector(`:scope > .${kt}`);if(!i){a?.remove();return}let d=t?.options.text?.mark,c=r[0].action,b=typeof d=="string"||d===void 0?d:Object.hasOwn(d,c)?d[c]:void 0,f=[ce(b,t?.source.batch)??"Changed by agent",s?"check this":o?"you kept this":""].filter(Boolean).join(" \xB7 ");if(!f){a?.remove();return}a||(a=document.createElement("span"),a.className=kt,this.append(a)),a.textContent=f}};var Cn=String.raw,Sn=["change","batchstart","batchend"],ye=(n,e,t)=>`${n} ${n===1?e:t}`,Tt=(n,e)=>n.reversibleUntil!==void 0&&e>n.reversibleUntil,Rn=2**31-1,An=5;function Ln(n,e,t){let r=e.applied+e.reverted,i=e.pending+e.failed;return t.running?He(n?.working||"{agent} is working",t):e.applied>0&&n?.title?He(n.title,t):r===0?i?`${t.actor.name} prepared ${ye(i,"action","actions")} for you`:`${t.actor.name} didn't change anything`:e.applied===0?e.reverted===1?"You undid the change":`You undid all ${e.reverted} changes`:`${t.actor.name} made ${ye(r,"change","changes")}`}function re(n,e,t,r,...i){let s=ce(n,t,...i);return s===void 0||r&&s===""?e:s}function Ct(n){return[n.applied&&ye(n.applied,"change","changes"),n.flagged&&`${n.flagged} to check`,n.pending&&`${n.pending} waiting for you`,n.failed&&`${n.failed} didn't go through`].filter(Boolean).join(", ")}function $n(n){let e=Ct(n),t=n.reverted&&n.applied?`You undid ${n.reverted}.`:"";return[e&&`${e}.`,t].filter(Boolean).join(" ")}var Hn=Cn`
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
`,Be,Mn=()=>(Be||(Be=new CSSStyleSheet,Be.replaceSync(Hn)),Be),g=(n,e="",t="")=>{let r=document.createElement(n);return e&&(r.className=e),t&&(r.textContent=t),r},On=(n,e)=>!n||!n.includes("{id}")?n:/^[\w-]{1,100}$/.test(e)?n.replace("{id}",e):null,y=(n,e)=>{n.hidden=!e},w=(n,e)=>{n.textContent!==e&&(n.textContent=e)},le=(n,e)=>{n.getAttribute("aria-label")!==e&&n.setAttribute("aria-label",e)};function Et(n,e,t){if(e.parentNode===n&&e.nextElementSibling===t)return;let r=n.moveBefore;if(r&&e.isConnected&&n.isConnected)try{r.call(n,e,t);return}catch{}n.insertBefore(e,t)}var Ne=class extends HTMLElement{static observedAttributes=["surface","confirm-href","ledger","actions","review-href","collapsible","folded"];#e=this.attachInternals();#i=this.attachShadow({mode:"open"});#n=null;#r;#d;#t=new Map;#p=new Map;#s=new Map;#c=null;#y=new Set;#l=new Map;#C;#u;#m;#S;#b;#f;#k;#a;#q;#R;#$;#T;#A;#g;#L;#x;#M;#h;#o;#E;constructor(){super(),this.#i.adoptedStyleSheets=[Mn()],this.#N(),this.#i.addEventListener("click",e=>{e.target.closest("[data-act=fold]")?this.#v():this.#w(e)})}connectedCallback(){this.#O()}disconnectedCallback(){this.#d?.(),this.#d=void 0,clearTimeout(this.#C)}attributeChangedCallback(e,t,r){t!==r&&(e==="folded"&&this.#a&&this.#H(),this.isConnected&&(e==="ledger"?this.#O():this.#I()))}#O(){this.#d?.(),this.#d=ne(this,Sn,e=>{let t=e?.source??null;this.#n=t,this.#r=e?.options.text,this.#I()})}#N(){this.#u=g("section","panel"),this.#u.part.add("panel"),this.#m=g("div","top"),this.#S=g("header","head"),this.#S.part.add("header"),this.#b=g("span","intent"),this.#f=g("h2","title"),this.#f.id="ashi-review-title",this.#f.tabIndex=-1,this.#u.setAttribute("aria-labelledby",this.#f.id),this.#k=g("p","sub"),this.#a=g("button","fold"),this.#a.type="button",this.#a.dataset.act="fold",this.#q=g("span","fold-text");let e=g("span","chevron");e.setAttribute("aria-hidden","true"),this.#a.append(this.#q,e),this.#S.append(this.#a,this.#b,this.#f,this.#k),this.#R=g("div","pin"),this.#R.part.add("pin"),this.#$=g("h3","pin-title"),this.#$.textContent="Needs you",this.#T=g("ul","pin-list"),this.#R.append(this.#$,this.#T),this.#m.append(this.#S,this.#R),this.#A=g("div","trail-box"),this.#A.part.add("group"),this.#g=g("ol","trail"),this.#A.append(this.#g),this.#L=g("li","working");let t=g("span","dots");t.setAttribute("aria-hidden","true"),t.append(g("i"),g("i"),g("i")),this.#L.append(g("span","words","Still working"),t),this.#x=g("div","foot"),this.#M=g("span"),this.#h=g("span","error"),this.#o=g("button","","Undo all"),this.#o.dataset.act="undo-all",this.#E=g("a","site"),this.#E.dataset.act="site",this.#x.append(this.#M,this.#h,this.#E,this.#o),this.#u.append(this.#m,this.#A,this.#x),this.#i.replaceChildren(this.#u),this.#I()}#v(){let e=!this.hasAttribute("folded");this.toggleAttribute("folded",e),this.dispatchEvent(new CustomEvent("ashi-review-fold",{detail:{folded:e},bubbles:!0,composed:!0}))}#H(){this.hasAttribute("folded")&&this.#i.activeElement&&this.#i.activeElement!==this.#a&&this.#a.focus({preventScroll:!0})}async#w(e){let t=e.target.closest("[data-act]"),r=this.#n;if(!t||!r||t.tagName==="A")return;let{act:i,id:s}=t.dataset;if(i==="goto"&&s)return this.#_(s);if(i==="pin"&&s)return this.#z(s);let o=i==="undo"&&s?"revert":i==="keep"&&s?"keep":i==="undo-all"?"revert-all":null;if(!o)return;let a=s??"undo-all",d={control:t,row:a};this.#y.add(d);let c;try{c=o==="revert"?await r.revert(s):o==="keep"?await r.keep(s):await r.revertAll()}catch(b){c={ok:!1,reason:b instanceof Error?b.message:String(b)}}finally{this.#y.delete(d)}let l=!c.ok&&o==="revert-all"&&(c.reverted??0)>0;if(c.ok?this.#l.delete(a):this.#l.set(a,(l?"Undid some, then stopped":{revert:"Couldn't undo",keep:"Couldn't keep","revert-all":"Couldn't undo all"}[o])+`: ${c.reason}`),this.#I(),!c.ok&&!l){let b=o==="revert-all"?{kind:o,reason:c.reason}:{kind:o,id:s,reason:c.reason};this.dispatchEvent(new CustomEvent("ashi-review-refused",{detail:b,bubbles:!0,composed:!0}))}}refresh(){this.#I()}#_(e){this.dispatchEvent(new CustomEvent("ashi-review-goto",{detail:{id:e},bubbles:!0,composed:!0,cancelable:!0}))}#z(e){let t=this.#t.get(e)?.li;if(!t)return;let r=matchMedia("(prefers-reduced-motion: reduce)").matches,i=getComputedStyle(this.#m).position==="sticky"?this.#m.getBoundingClientRect().height:0,s=t.getBoundingClientRect().top-this.#u.getBoundingClientRect().top;this.#u.scrollTo({top:this.#u.scrollTop+s-i-8,behavior:r?"auto":"smooth"}),t.focus({preventScroll:!0})}#P(e){let t=g("li","item");t.dataset.id=e,t.tabIndex=-1,t.part.add("item");let r=g("span","lead");t.addEventListener("focusout",H=>{H.target===t&&w(r,"")});let i=g("div","body"),s=g("bdi","what"),o=g("div","diff"),a=g("bdi","before");a.part.add("before");let d=g("span","arrow","\u2192");d.setAttribute("aria-hidden","true");let c=g("bdi","after");c.part.add("after"),o.append(a,d,c);let l=g("bdi","reason"),b=g("div","error"),p=g("span","badge");i.append(s,o,l,b,p);let f=g("div","actions");f.part.add("action");let v=g("span","note"),A=g("button","","Keep");A.dataset.act="keep",A.dataset.id=e;let L=g("button","","Undo");L.dataset.act="undo",L.dataset.id=e;let S=g("button");S.dataset.act="goto",S.dataset.id=e;let M=g("a");return f.append(v,A,L,S,M),t.append(r,i,f),{li:t,lead:r,what:s,diff:o,before:a,arrow:d,after:c,reason:l,error:b,badge:p,note:v,keep:A,undo:L,goto:S,link:M}}#F(){let e=g("li","step");e.part.add("reads");let t=g("span","dots");t.setAttribute("aria-hidden","true");let r=g("bdi","words");return e.append(r,t),{li:e,words:r,dots:t}}#U(e){let t=g("li"),r=g("span","pin-glyph");r.part.add("pin-glyph"),r.setAttribute("aria-hidden","true");let i=g("button","pin-entry");i.type="button",i.dataset.act="pin",i.dataset.id=e;let s=g("span","tag");return t.append(r,i,s),{li:t,glyph:r,button:i,tag:s}}#J(e){let t=[];for(let r of e){let i=t.at(-1);r.risk!=="read"?t.push({kind:"record",record:r}):i?.kind==="reads"?i.reads.push(r):t.push({kind:"reads",reads:[r]})}return t}#I(){let e=this.#n,t=this.#r,r=e?.batch??null;V(this.#e,this,"running",!!r?.running);let i=this.#i.activeElement,s=i?.closest("li[data-id]"),o=i?.dataset.act,a=o==="keep"?this.#j():(o==="undo"||o==="undo-all")&&this.#B();if(i&&a&&(o!=="undo-all"&&s?s.focus({preventScroll:!0}):this.#f.focus({preventScroll:!0}),i=this.#i.activeElement,s=i?.closest("li[data-id]")),clearTimeout(this.#C),!e||!r){V(this.#e,this,"has-flagged",!1);for(let u of this.#t.values())u.li.remove();for(let u of this.#p.values())u.li.remove();for(let u of this.#s.values())u.li.remove();this.#t.clear(),this.#p.clear(),this.#s.clear(),this.#c=null,w(this.#f,"Nothing changed yet"),y(this.#b,!1),y(this.#k,!1),this.#D(null,null);for(let u of[this.#R,this.#A,this.#x])y(u,!1);return}r.id!==this.#c&&(this.#c=r.id,this.#l.clear());let d=e.current(),c=d.filter(u=>u.risk!=="read"),l=e.summary(),b=u=>u.risk==="reversible"&&!!u.flag&&!u.reviewed&&(u.status==="applied"||u.status==="reverting"),p=(u,m)=>u.seq-m.seq,f=c.filter(b),A=[...c.filter(u=>u.risk==="irreversible"&&(u.status==="pending"||u.status==="failed")).sort(p),...f.sort(p)];V(this.#e,this,"has-flagged",f.length>0),w(this.#b,r.intent??""),y(this.#b,!!r.intent),w(this.#f,Ln(t,l,r));let L=$n(l);w(this.#k,L),y(this.#k,!!L),this.#D(r,l);let S=Date.now(),M=new Map;for(let u of c)M.set(u.summary,(M.get(u.summary)??0)+1);let H=new Map,j=new Map(c.map(u=>{if(M.get(u.summary)<2)return[u.id,u.summary];let m=(H.get(u.summary)??0)+1;return H.set(u.summary,m),[u.id,`${u.summary} (${m})`]})),W=new Set,X=new Set,K=this.#g.firstElementChild,_=u=>{u!==K&&Et(this.#g,u,K),K=u.nextElementSibling};for(let u of this.#J(d))if(u.kind==="record"){let m=u.record;W.add(m.id);let k=this.#t.get(m.id);k||(k=this.#P(m.id),this.#t.set(m.id,k)),this.#G(k,m,j.get(m.id),l,b(m),S,c),_(k.li)}else{let m=u.reads[0].id;X.add(m);let k=this.#p.get(m);k||(k=this.#F(),this.#p.set(m,k)),w(k.words,`Looked around ${ye(u.reads.length,"time","times")}`);let z=Math.min(u.reads.length,An);k.dots.childElementCount!==z&&k.dots.replaceChildren(...Array.from({length:z},()=>g("i"))),_(k.li)}r.running?_(this.#L):this.#L.isConnected&&this.#L.remove();for(let[u,m]of this.#t)W.has(u)||(m.li.remove(),this.#t.delete(u));for(let[u,m]of this.#p)X.has(u)||(m.li.remove(),this.#p.delete(u));y(this.#A,this.#g.childElementCount>0),this.#W(A);let h=c.filter(u=>u.status==="applied"&&u.batch===r.id),x=[...h].reverse().findIndex(u=>Tt(u,S)),q=x===-1?h.length:x,N=!r.running&&q>0,B=Math.min(...h.map(u=>u.reversibleUntil??1/0).filter(u=>u>=S));Number.isFinite(B)&&(this.#C=setTimeout(()=>this.#I(),Math.min(B-S+1,Rn)));let se=this.#B();se&&this.#o.isConnected?this.#o.remove():!se&&!this.#o.isConnected&&this.#x.append(this.#o);let R=this.getAttribute("review-href");R&&(this.#E.getAttribute("href")!==R&&this.#E.setAttribute("href",R),w(this.#E,re(t?.siteLink,"Review and undo on the site",r,!0,l))),y(this.#E,!!R),y(this.#x,N||!!R);let $=l.final?re(t?.finalNote,"These changes are final.",r,!1):re(t?.reversibleNote,"You can undo any of these.",r,!1);w(this.#M,$),y(this.#M,N&&!se&&!!$),y(this.#o,N&&!l.final&&q>1),w(this.#h,this.#l.get("undo-all")??""),y(this.#h,this.#l.has("undo-all")),le(this.#o,`Undo all ${ye(q,"change","changes")}`),this.#K(i,s)}#W(e){let t=new Set,r=this.#T.firstElementChild;for(let i of e){t.add(i.id);let s=this.#s.get(i.id);s||(s=this.#U(i.id),this.#s.set(i.id,s));let o=i.risk==="irreversible",a=this.#r?.pinned?.(i)||i.summary;w(s.button,a),s.glyph.classList.toggle("gate",o),s.glyph.part.toggle("pin-gate",o),w(s.tag,o?i.status==="failed"?"Didn't go through":"Waiting for you":""),y(s.tag,o),s.li!==r&&Et(this.#T,s.li,r),r=s.li.nextElementSibling}for(let[i,s]of this.#s)t.has(i)||(s.li.remove(),this.#s.delete(i));y(this.#R,e.length>0)}#D(e,t){let r=!!e&&this.hasAttribute("collapsible")&&this.hasAttribute("folded");if(this.#u.classList.toggle("folded",r),!e||!t||!this.hasAttribute("collapsible")){y(this.#a,!1);return}y(this.#a,!0);let i=Ct(t),s=`${e.actor.name}'s changes${i?`: ${i}`:""}`;w(this.#q,s),le(this.#a,s),this.#a.setAttribute("aria-expanded",String(!r))}#K(e,t){if(!e)return;if(e.isConnected&&e.checkVisibility()){this.#i.activeElement!==e&&e.focus({preventScroll:!0});return}this.#Y(e,t)&&(t?.isConnected?(this.#V(t,e.dataset.act),t.focus({preventScroll:!0})):this.#f.focus({preventScroll:!0}))}#V(e,t){let r=e.dataset.id,i=t==="undo"?"revert":t==="keep"?"keep":null,s=r?this.#n?.current().find(d=>d.id===r):void 0,o=r?this.#t.get(r):void 0;if(!i||!s||!o)return;let a=We(this.#r,i,s,{kind:i,record:s});w(o.lead,a)}#Y(e,t){if(!e)return!1;for(let r of this.#y)if(r.control===e||(r.row==="undo-all"?e===this.#o:t?.dataset.id===r.row))return!0;return!1}#B(){return this.getAttribute("actions")==="none"}#j(){return this.#B()||this.getAttribute("actions")==="undo"}#G(e,t,r,i,s,o,a){let d=this.#r,c=this.#n?.batch??null,l=this.getAttribute("surface")==="harness",b=t.risk==="irreversible";l&&e.goto.isConnected?e.goto.remove():!l&&!e.goto.isConnected&&e.link.before(e.goto);let p=this.#B(),f=this.#j();f&&e.keep.isConnected?e.keep.remove():!f&&!e.keep.isConnected&&e.note.after(e.keep),p&&e.undo.isConnected?e.undo.remove():!p&&!e.undo.isConnected&&(e.keep.isConnected?e.keep:e.note).after(e.undo);let v=i.final&&t.batch===this.#c||Tt(t,o),A=b?"gate":t.status==="reverted"?"reverted":s?"flagged":t.reviewed?"kept":"",L=A?`item ${A}`:"item";e.li.className!==L&&(e.li.className=L),e.li.part.toggle("item-flagged",s),e.li.part.toggle("item-gate",b);let S=!A&&(t.status==="applied"||t.status==="reverting"),M=t.action.replace(/[^\w-]/g,"-");e.li.part.toggle(`change-${M}`,S),e.li.dataset.status=t.status,w(e.what,r),w(e.before,t.beforeText??""),w(e.after,t.afterText??""),y(e.before,!!t.beforeText),y(e.arrow,!!t.beforeText&&!!t.afterText),y(e.after,!!t.afterText),y(e.diff,!!(t.beforeText||t.afterText)),w(e.reason,t.flag?.reason??""),y(e.reason,s&&!!t.flag),t.status!=="applied"&&this.#l.delete(t.id),w(e.error,this.#l.get(t.id)??""),y(e.error,this.#l.has(t.id));let H=b?[t.status==="pending"||t.status==="failed"?"Needs you. Can't be undone.":"Can't be undone.",t.batch===this.#c?"":"From an earlier visit."].filter(Boolean).join(" "):t.status==="reverted"?"Undone":s?"Check this":t.reviewed?"You kept this":"";w(e.badge,H),y(e.badge,!!H);let j="",W=!1,X=!1,K=!1,_=!1;if(b)if(t.status==="pending"||t.status==="failed"){j=(t.status==="failed"&&t.error?`It didn't go through: ${t.error}. `:"")+re(d?.gateNote,"Only you can do this.",c,!1);let h=On(this.getAttribute("confirm-href"),t.id);l?_=!!h:K=!0,_&&e.link.getAttribute("href")!==h&&e.link.setAttribute("href",h)}else j={confirming:"Checking\u2026",confirmed:"Confirmed.",expired:"This expired before it was confirmed."}[t.status]??(t.declinedBy==="cascade"?"Cancelled because you undid a change it needed.":re(d?.declinedNote,"You declined this.",c,!1,t,a));else t.status==="applied"?(v?j="Can't be undone now":X=!p,W=s&&!f):t.status==="reverting"&&(j="Undoing\u2026");if(w(e.note,j),y(e.note,!!j),y(e.keep,W),y(e.undo,X),y(e.goto,K),y(e.link,_),W&&le(e.keep,`Keep: ${r}`),X&&le(e.undo,`Undo: ${r}`),K){let h=re(d?.gotoLabel,"Review and confirm",c,!0);w(e.goto,h),le(e.goto,`${h}: ${r}`)}if(_){let h=re(d?.harnessLink,"Confirm on the site",c,!0);w(e.link,h),le(e.link,`${h}: ${r}`)}}};var In=String.raw,qn=In`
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
`,St=!1;function Rt(n=document){if(St)return;St=!0;let e=new CSSStyleSheet;e.replaceSync(qn),n.adoptedStyleSheets=[...n.adoptedStyleSheets,e]}function Bn(n=customElements){n.get("ashi-mark")||n.define("ashi-mark",qe),n.get("ashi-announcer")||n.define("ashi-announcer",Ie),n.get("ashi-review")||n.define("ashi-review",Ne),Rt()}Bn();var Nn="Applied, can be undone.",Dn="Waiting for the person to confirm on the site. Do not report this as done.",jn="Nothing was changed.",_n="The read failed.",zn="Read. Nothing was changed.",Pn="The change was applied anyway; the person can undo it.",At="This tool is no longer offered on this page.",xe=n=>n instanceof Error?n.message:String(n),Lt=n=>typeof n=="string"?n:JSON.stringify(n)??"",Fn=n=>typeof n=="object"&&n!==null&&!Array.isArray(n);function $t(n){if(n==null)return{content:[],isError:!1};if(typeof n=="object"&&Array.isArray(n.content)){let e=n,r={content:e.content.map(i=>{let s=i;return s?.type==="text"&&typeof s.text=="string"?{type:"text",text:s.text}:{type:"text",text:Lt(i)}}),isError:e.isError===!0};return Fn(e.structuredContent)&&(r.structuredContent=e.structuredContent),r}return{content:[{type:"text",text:Lt(n)}],isError:!1}}var ue=(...n)=>n.filter(Boolean).map(e=>({type:"text",text:e})),we=n=>({content:ue(n,jn),isError:!0});function Ht(n,e){return e.structuredContent&&(n.structuredContent=e.structuredContent),e.isError&&(n.isError=!0),n}function Un(){let n=globalThis,e=n.document?.modelContext??n.navigator?.modelContext;return typeof e?.registerTool=="function"?e:void 0}var Mt={read:0,reversible:1,irreversible:2};function Jn(n,e,t,r){if(t?.readOnlyHint===!0&&(t.destructiveHint===!0||t.consequentialHint===!0)){let o=t.consequentialHint===!0?"consequentialHint":"destructiveHint";throw new Error(`Tool "${n}": readOnlyHint: true contradicts ${o}: true. Fix the annotations.`)}if(e===void 0){if(!(!!t&&(t.readOnlyHint!==void 0||t.destructiveHint!==void 0||t.consequentialHint!==void 0)))throw new Error(`Tool "${n}" needs a risk, or annotations that imply one (readOnlyHint, destructiveHint, consequentialHint)`);if(t.readOnlyHint===!0)e="read";else return t.destructiveHint===!1&&t.consequentialHint!==!0&&r?"reversible":"irreversible"}if(e==="read"&&t?.destructiveHint!==void 0)throw new Error(`Tool "${n}": risk "read" would lower destructiveHint: ${t.destructiveHint}, which only a tool that changes things carries. Fix the risk or the annotations.`);let i=t?.consequentialHint===!0?"consequentialHint: true":t?.readOnlyHint===!1?"readOnlyHint: false":void 0,s=t?.consequentialHint===!0?"irreversible":i?"reversible":void 0;if(i&&s&&Mt[e]<Mt[s])throw new Error(`Tool "${n}": risk "${e}" would lower ${i}. Fix the risk or the annotations.`);return e}function Wn(n,e){if(n==="read")return{...e,readOnlyHint:!0};let t={...e};return t.readOnlyHint&&(t.readOnlyHint=!1),n==="irreversible"&&Object.assign(t,{consequentialHint:!0,destructiveHint:!0}),t}function Ot(n,e={}){let t=e.actor??{kind:"agent",name:"Browser agent",via:"webmcp"},r=e.intent??"Agent session",i=e.idleMs??45e3,s=[],o=new Set,a=null,d=0,c,l=0,b=()=>{l++};n.addEventListener("active",b);let p,f=!1,v=()=>{f=!0,clearTimeout(c),n.removeEventListener("active",b)},A=()=>{let h=n.batch;return!!h?.running&&h.id===a},L=()=>{d++,clearTimeout(c),n.batch?.running||(a=n.startBatch(r,t).id)},S=[],M=()=>{if(d--,d>0)return;let h=S;S=[],h.forEach(x=>x()),A()&&H()},H=()=>{clearTimeout(c),c=setTimeout(()=>{A()&&d===0&&n.endBatch()},i)},j=()=>{let h=n.batch;return f||!h?.running||h.actor.kind!==t.kind||h.actor.name!==t.name||h.actor.via!==t.via?!1:(a=h.id,d===0&&H(),!0)},W=h=>{if(o.has(h.name))throw new Error(`Tool "${h.name}" is already wrapped`);return o.add(h.name),s.push(h),h};function X(h,x){if(o.has(h.name))throw new Error(`Tool "${h.name}" is already wrapped`);let q=x.action??h.name,N=Jn(h.name,x.risk,h.annotations,!!x.revert);N==="reversible"&&!x.canRevert&&!x.current&&console.warn(`@ashiato/webmcp: tool "${h.name}" can be undone but has no current or canRevert, so an undo can overwrite the person's later edits.`),n.register(q,{risk:N,creates:x.creates,revert:x.revert,undoForMs:x.undoForMs,canRevert:x.canRevert,current:x.current,apply:async $=>{let u=$.status==="applied"?p:void 0;p=void 0;let m=await h.execute($.after,{...u?.options,record:$});u&&(u.result=m)}});let B=async($,u)=>{if(f)return we(At);let m,k;try{if(m=x.describe($),k=x.after?x.after($):$??null,!m||typeof m.summary!="string"||!m.target)throw new Error("This call could not be described.")}catch(oe){return we(xe(oe))}let z={action:q,target:m.target,after:k,summary:m.summary};m.before!==void 0&&(z.before=m.before),m.beforeText!==void 0&&(z.beforeText=m.beforeText),m.afterText!==void 0&&(z.afterText=m.afterText),m.flag&&(z.flag=m.flag),m.expiresAt!==void 0&&(z.expiresAt=m.expiresAt),m.refs&&(z.refs=m.refs);let an={id:m.target.id,label:m.target.label};try{L()}catch(oe){return d--,we(xe(oe))}n.setActive(an);let dn=l;try{let oe={options:u},ht;p=oe;try{ht=n.record(z)}finally{p=void 0}let Ce;try{Ce=await ht}catch(P){return we(xe(P))}if(Ce.status==="done"){let P;try{P=$t(await h.execute(k,{...u,record:Ce}))}catch(cn){return{content:ue(xe(cn),_n),isError:!0}}return Ht({content:P.content.length?P.content:ue(zn)},P)}if(Ce.status==="applied"){let P=$t(oe.result);return Ht({content:[...P.content,...ue(P.isError?Pn:Nn)]},P)}return{content:ue(Dn)}}finally{l===dn&&n.setActive(null),M()}},se=Wn(N,h.annotations),R={name:h.name,description:h.description,annotations:se,execute:B};return h.title!==void 0&&(R.title=h.title),h.inputSchema!==void 0&&(R.inputSchema=h.inputSchema),h.outputSchema!==void 0&&(R.outputSchema=h.outputSchema),W(Object.freeze(R))}function K(h){return W(Object.freeze({...h,inputSchema:{type:"object",properties:{}},annotations:{readOnlyHint:!0},execute:async()=>f?we(At):(d>0&&await new Promise(x=>S.push(x)),A()&&(clearTimeout(c),n.endBatch()),{content:ue(n.toAgentText())})}))}async function _(h,x={}){let q={registered:[],failed:[]},N=Un(),{signal:B}=x;return B?.aborted?(v(),q):(B?.addEventListener("abort",v,{once:!0}),N&&(await Promise.allSettled(h.map(async R=>{let $=await N.registerTool(R,B?{signal:B}:void 0);if(q.registered.push(R.name),!B)return;let u=()=>{try{typeof $?.unregister=="function"?$.unregister():N.unregisterTool?.(R.name)}catch{}};B.aborted?u():B.addEventListener("abort",u,{once:!0})}))).forEach((R,$)=>{if(R.status==="fulfilled"||R.reason?.name==="AbortError")return;let m=h[$].name,k=xe(R.reason);q.failed.push({name:m,reason:k}),console.warn(`@ashiato/webmcp: could not register tool "${m}": ${k}`)}),q)}return Object.freeze({wrapTool:X,finishTool:K,register:_,resume:j,get tools(){return s.slice()}})}function C(n){return Object(n)===n&&!Array.isArray(n)}function F(n){return String(n)===n}function Ke(n){return Number.isInteger(n)}function It(n){return Number.isFinite(n)}function U(n,e){let t=n;for(let r of e.split("."))t=C(t)?t[r]:void 0;return t}function De(n){return Array.isArray(n)&&n.every(e=>C(e)&&F(e.id)&&F(e.merchandiseId)&&Ke(e.quantity)&&F(e.title))}var O=n=>F(n)&&n?n:It(n)?String(n):void 0,Nt=n=>Ke(n)&&n>=0?n:void 0;function ke(n){if(Array.isArray(n))return n;if(C(n)){if(Array.isArray(n.nodes))return n.nodes;if(Array.isArray(n.edges))return n.edges.map(e=>C(e)?e.node:void 0)}}function Ye(n){let e=C(n)&&C(n.cart)?n.cart:n;if(!C(e))return null;let t=ke(e.lines)??ke(e.line_items)??ke(e.items);if(!t)return null;let r=[];for(let i of t){if(!C(i))return null;let s=C(i.merchandise)?i.merchandise:C(i.item)?i.item:{},o=C(s.product)?s.product:{},a=O(i.id)??O(i.key),d=O(s.id)??O(i.merchandiseId)??O(i.variant_id),c=Nt(i.quantity);if(!a||!d||c===void 0)return null;let l=O(o.title)??O(s.title)??O(i.title)??O(i.product_title)??"an item";r.push({id:a,merchandiseId:d,quantity:c,title:l})}return r}function Ge(n){if(!C(n))return null;let e=C(n.cart)?n.cart:n,t=ke(e.line_items)??ke(e.lines);if(!t)return null;let r=[];for(let i of t){if(!C(i))return null;let s=C(i.item)?i.item:C(i.merchandise)?i.merchandise:{},o=O(s.id)??O(i.merchandiseId)??O(i.variant_id)??O(i.id),a=Nt(i.quantity)??1;if(!o)return null;r.push({merchandiseId:o,quantity:a})}return r}function I(n){let e=new Map;for(let t of n)t.quantity>0&&e.set(t.merchandiseId,(e.get(t.merchandiseId)??0)+t.quantity);return e}function je(n,e){let t=I(n),r=I(e);if(t.size!==r.size)return!1;for(let[i,s]of t)if(r.get(i)!==s)return!1;return!0}function Y(n,e,t=()=>{}){return e.find(r=>r.merchandiseId===n)?.title??t(n)??`item ${n.split("/").pop()}`}function Dt(n,e){let t=I(n);return[...I(e)].flatMap(([r,i])=>(t.get(r)??0)<i?[r]:[])}function jt(n,e,t){let r=I(n);return[...I(e).keys()].filter(i=>!r.has(i)&&!t.has(i))}function _t(n){let e=[],t=/- (.+?) \(id: gid:\/\/shopify\/Product\/\d+, handle: [^,)]+, variant_id: (gid:\/\/shopify\/ProductVariant\/\d+)\)/g;for(let i of n.matchAll(t))e.push([i[2],i[1]]);let r=/^(.+?) has \d+ variants?\./m.exec(n)?.[1];if(r)for(let i of n.matchAll(/- (.+?) \(id: (gid:\/\/shopify\/ProductVariant\/\d+)\)/g))e.push([i[2],i[1]==="Default Title"?r:`${r} \u2013 ${i[1]}`]);return e}function qt(n){return n.length<2?n[0]??"":`${n.slice(0,-1).join(", ")} and ${n.at(-1)}`}var Ve=(n,e)=>e>1?`${e} ${n}`:n;function Xe(n,e,t){let r=I(n),i=I(e),s={added:[],removed:[],changed:[]};for(let[o,a]of i){let d=r.get(o);d===void 0?s.added.push([t(o),a]):d!==a&&s.changed.push([t(o),d,a])}for(let[o]of r)i.has(o)||s.removed.push(t(o));return s}function zt(n,e,t=()=>{}){let r=Xe(n,e,o=>Y(o,n,t)),i=[r.added.length,r.removed.length,r.changed.length].filter(Boolean).length,s=r.added.length+r.removed.length+r.changed.length;if(!s)return"No change to your cart";if(i>1)return`Changed ${s} items in your cart`;if(r.changed.length){let[o,a,d]=r.changed[0];return s===1?`Changed ${o} from ${a} to ${d}`:`Changed ${s} items in your cart`}return r.removed.length?s===1?`Removed ${r.removed[0]}`:s===2?`Removed ${qt(r.removed)}`:`Removed ${r.removed[0]} and ${s-1} more`:s===1?`Added ${Ve(...r.added[0])}`:s===2?`Added ${qt(r.added.map(o=>Ve(...o)))}`:`Added ${r.added[0][0]} and ${s-1} more`}function Qe(n){let e=n.filter(t=>t.quantity>0);return e.length?e.map(t=>Ve(t.title,t.quantity)).join(", "):"Your cart was empty"}function Pt(n,e,t=()=>{}){let r=I(n),i=I(e),s=[...new Set([...r.keys(),...i.keys()])].filter(c=>r.get(c)!==i.get(c));if(!s.length)return null;if(s.length===1)return{};let o=s.every(c=>!r.get(c)),a=s.every(c=>!i.get(c));return s.length===2&&(o||a)?{}:{afterText:s.map(c=>{let l=(i.get(c)??0)-(r.get(c)??0);return`${l>0?"+":"\u2212"}${Math.abs(l)} ${Y(c,n,t)}`}).join(", ")}}function Ft(n,e){let{before:t}=n;if(!t||!e)return`Undid: ${n.summary}.`;let r=Xe(t,e,s=>Y(s,[...e,...t])),i=r.added.length+r.removed.length+r.changed.length;return i===1&&r.added.length?`Took ${r.added[0][0]} out of your cart.`:i===1&&r.removed.length?`${r.removed[0]} is back in your cart.`:`Undid: ${n.summary[0].toLowerCase()}${n.summary.slice(1)}.`}function Ut(n,e){let{before:t}=n;if(!t||!e)return`Kept: ${n.summary}.`;let r=Xe(t,e,s=>Y(s,[...e,...t])),i=[...r.added.map(([s])=>s),...r.removed,...r.changed.map(([s])=>s)];return i.length===1?`Kept ${i[0]}.`:`Kept: ${n.summary}.`}function Ze(n,e){let t=I(e),r=new Set,i=[];for(let s of n){let o=r.has(s.merchandiseId)?0:t.get(s.merchandiseId)??0;r.add(s.merchandiseId),o!==s.quantity&&i.push({id:s.id,quantity:o})}for(let[s,o]of t)r.has(s)||i.push({merchandiseId:s,quantity:o});return i}function Jt(n){let e=[];for(let i of n.matchAll(/^- (.+?) \(id: gid:\/\/shopify\/Product\/\d+, handle: [^,)]+\)/gm))e.push({title:i[1],looked:!1});let t=/^(.+?) has \d+ variants?\./m.exec(n)?.[1],r=[...n.matchAll(/^- .+\(id: gid:\/\/shopify\/ProductVariant\/\d+\).*$/gm)].map(i=>i[0]);return t&&r.length&&r.every(i=>i.endsWith(" - unavailable"))&&e.push({title:t,looked:!0}),e}function Bt(n){return n.replace(/\([^)]*\)/g," ").toLowerCase().split(/[^\p{L}\p{N}]+/u).flatMap(e=>e?[e.length>3&&e.endsWith("s")?e.slice(0,-1):e]:[])}function et(n,e){let t=new Set(Bt(n)),r=Bt(e);return r.length>0&&r.every(i=>t.has(i))}function Wt(n,e,t,r=()=>{}){let i=I(n);return[...I(e).keys()].filter(s=>!i.has(s)&&!t.some(o=>et(o,Y(s,n,r))))}var ot=()=>globalThis.Shopify?.actions,G=document.modelContext?.__ashiato??navigator.modelContext?.__ashiato,Kn=new Map([["search_catalog","Searched the store"],["get_cart","Read the cart"],["ask_business","Asked about the store"],["get_ucp_profile","Read the store's agent profile"]]),Vn=new Map([["browse_store",n=>Kt(n,"navigate")&&tt(n,"collection")?"Opened a collection page":"Browsed the store"],["get_product",n=>Kt(n,"catalog.navigate")?"Opened a product page":"Looked at a product"],["show_variant",n=>{if(!tt(n,"catalog.variant_id")&&!tt(n,"catalog.selected_options"))throw new Error("Provide either catalog.variant_id or catalog.selected_options.");return"Opened a product option's page"}],["proceed_to_checkout",()=>{if(ee&&!ee.some(n=>n.quantity>0))throw new Error("Cart is empty. Add items before checking out.");return"Opened checkout"}],["manage_orders",()=>"Opened the order history page"]]),Kt=(n,e)=>U(n,e)===!0,tt=(n,e)=>{let t=U(n,e);return t!=null&&t!==""},Yn=new Set(["create_cart","update_cart","cancel_cart"]),Vt={id:"cart",label:"Cart"},T=new te({stepTimeoutMs:15e3}),Gn=2e4,Pe=Ot(T,{actor:{kind:"agent",name:"Your assistant",via:"webmcp"},intent:"",idleMs:Gn}),at=0;function nt(n){return{...n,async execute(...e){ct(),at++;try{return await n.execute(...e)}finally{at--}}}}function Yt(){at===0&&T.batch?.running&&T.endBatch()}var ee=null,ie=new Map,dt="ashiato:shopify:run",Xn=30*6e4,Te=new Map,_e;function Qn(){try{let n=JSON.parse(sessionStorage.getItem(dt)??"null");return n&&Date.now()-n.at<Xn&&Array.isArray(n.records)&&Array.isArray(n.afterCart)&&n.records.length?n:null}catch{return null}}function Gt(){let n=T.export({redact:e=>e});try{if(!n.length)return sessionStorage.removeItem(dt);let e=n.flatMap(t=>ie.has(t.id)?[[t.id,ie.get(t.id)]]:[]);sessionStorage.setItem(dt,JSON.stringify({at:Date.now(),records:n,afterCart:e,running:T.batch?.running===!0,names:[...pe],missed:J,queries:Ee,pins:[...Te]}))}catch{}}function ct(){if(_e!==void 0)return;let n=Qn();if(!n||T.current().length||T.batch){_e=null;return}if(n.records.every(e=>he.has(e.action)))try{T.import(n.records,{running:n.running===!0}),n.running&&Pe.resume();for(let[e,t]of n.afterCart)ie.set(e,t);for(let[e,t]of n.names??[])pe.has(e)||pe.set(e,t);for(let[e,t]of n.pins??[])Te.set(e,t);n.running&&(J=n.missed??[],Ee=n.queries??[]),document.querySelector("ashi-review")?.refresh?.(),Fe(),_e=n}catch(e){console.warn("[ashiato] Couldn't load the agent's changes from the last page.",e),_e=null}}var lt=new Map,he=new Map,pe=new Map,fe=n=>pe.get(n),Z=null,J=[],Ee=[];function Xt(n,e,t){try{let r=n==="search_catalog"?U(e,"catalog.query")??U(e,"query"):void 0,i=F(r)?r:void 0;i&&Ee.push(i);for(let s of Jt(ut(t)))(s.looked||i&&et(i,s.title))&&!J.includes(s.title)&&J.push(s.title)}catch{}}function ze(n){return n.length<2?n[0]??"":`${n.slice(0,-1).join(", ")} and ${n.at(-1)}`}function ut(n){let e=ft(n);if(F(e))return e;let t=U(e,"content");return Array.isArray(t)?t.map(r=>rn(r)??"").join(`
`):""}function rn(n){let e=U(n,"text");return F(e)?e:void 0}function rt(n){try{for(let[e,t]of _t(ut(n)))pe.set(e,t)}catch{}}function ft(n){if(!F(n))return n;try{return JSON.parse(n)}catch{return n}}async function D(){let n=lt.get("get_cart");if(n){let s=ft(await n.execute({},{})),o=Ye(U(s,"structuredContent"));if(o){ee=o;for(let a of o)pe.set(a.merchandiseId,a.title);return o}}let e=ot();if(!e)throw new Error("Shopify's cart actions aren't ready on this page.");let t=await e.getCart(),r=U(t,"cart");if(r===null||U(r,"totalQuantity")===0)return ee=[],ee;let i=Ye(t);if(!i)throw new Error("Couldn't read the cart.");return ee=i,i}function Qt(n){if(C(n)){if(n.isError===!0){let e=n.content;return(Array.isArray(e)?e.map(r=>rn(r)??"").join(" "):"")||"The store refused the change."}if(Array.isArray(n.userErrors)&&n.userErrors.length)return"The store refused the change."}}function it(n,e,t){let{record:r,...i}=t,s=lt.get(n);if(!s)throw new Error("This tool is no longer offered on this page.");return s.execute(e,i)}function Zn(n,e){if(!ee)throw new Error("The cart hasn't loaded yet. Try again in a moment.");let t=ee.map(d=>({...d})),r=n==="cancel_cart"?[]:Ge(e);if(!r)return{target:Vt,before:t,summary:"Changed your cart",beforeText:Qe(t)};let i=Pt(t,r,fe)??{beforeText:Qe(t)},s={target:Vt,before:t,summary:zt(t,r,fe),...i},o=Z?jt(t,r,Z.asked):[],a=d=>d.map(c=>Y(c,t,fe)).join(", ");if(Z&&o.length)s.flag={reason:`The store couldn't add ${a(Z.missing)}. Your assistant added ${a(o)} instead.`},Te.set(s.flag.reason,`${a(o)} in place of ${a(Z.missing)}`);else if(J.length){let d=Wt(t,r,Ee,fe).map(l=>Y(l,t,fe)),c=J.length===1;d.length&&(s.flag={reason:`${ze(J)} ${c?"was":"were"} out of stock. Your assistant added ${ze(d)}.`},Te.set(s.flag.reason,`${ze(d)} in place of ${ze(J)}`))}return s}function Zt(n){lt.set(n.name,n);let e=he.get(n.name);if(e)return e;let t={name:n.name,title:n.title,description:n.description,inputSchema:n.inputSchema,outputSchema:n.outputSchema,annotations:n.annotations};try{let r=Kn.get(n.name);if(r!==void 0){let s=Pe.wrapTool({...t,async execute(a,d){let c=await it(n.name,a,d);return rt(c),Xt(n.name,a,c),c}},{risk:"read",describe:()=>({target:{id:`shopify:${n.name}`,label:r},summary:r})}),o=nt(s);return he.set(n.name,o),o}let i=Vn.get(n.name);if(i){let{readOnlyHint:s,...o}=n.annotations??{},a=Pe.wrapTool({...t,annotations:o,async execute(c,l){let b=await it(n.name,c,l);return rt(b),Xt(n.name,c,b),b}},{risk:"read",describe:c=>{let l=i(c);return{target:{id:`shopify:${n.name}`,label:l},summary:l}}}),d=nt({...a,annotations:n.annotations??a.annotations});return he.set(n.name,d),d}if(Yn.has(n.name)){let s=Pe.wrapTool({...t,async execute(a,d){let c=d.record.before;if(!De(c))throw new Error("This call could not be described.");if(!je(await D(),c))throw new Error("The cart changed just now. Read it again and retry.");let l=await it(n.name,a,d),b=Qt(ft(l));if(b)throw new Error(b);let p=await D(),f=n.name==="cancel_cart"?[]:Ge(a),v=f?Dt(p,f):[];if(v.length){let A=v.map(H=>Y(H,p,fe)).join(", "),L=Ze(p,c),S=ot();L.length&&S&&await S.updateCart({lines:L}).catch(()=>{});let M=await D();if(je(M,c))throw Z={missing:v,asked:new Set(f?.map(H=>H.merchandiseId))},new Error(`The store didn't add ${A} (out of stock, or not in that quantity), so the cart was put back as it was. Call again without ${v.length===1?"it":"them"}, or with a substitute.`);return ie.set(d.record.id,M),{content:[{type:"text",text:`${ut(l)}
Not added: ${A}.`}]}}return ie.set(d.record.id,p),d.record.flag&&(Z=null,J=[]),l}},{risk:"reversible",describe:a=>Zn(n.name,a),async canRevert(a){let d=ie.get(a.id);return d?je(await D(),d)||"The cart has changed since. Undo would overwrite that change, so it was left as it is.":"This change can't be undone here."},async revert(a){if(!De(a.before))throw new Error("This change can't be undone here.");let d=Ze(await D(),a.before),c=ot();if(d.length&&c){let l=Qt(await c.updateCart({lines:d}));if(l)throw new Error(l)}await D()}}),o=nt(s);return he.set(n.name,o),o}}catch(r){console.warn(`[ashiato] Couldn't wrap ${n.name}; passing it through.`,r)}return G?.passed.push(n.name),{...n,async execute(...r){let i=await n.execute(...r);return rt(i),i}}}function er(n){return"promise"in n&&n.promise instanceof Promise}function tr(n){console.warn("[ashiato]",n)}var sn=(n,e,t)=>`${n} ${n===1?e:t}`,en=n=>De(n.before)?n.before:void 0;function nr(n,e){let t=n.applied?`${e.actor.name} made ${sn(n.applied,"change","changes")} to your cart.`:`${e.actor.name} made no changes.`;return n.flagged?`${t} ${n.flagged} ${n.flagged===1?"needs":"need"} a look.`:t}function rr(n,e,t){let r=ie.get(e.id);if(t.kind==="revert-all")return t.failed?`Undid ${sn(t.records.length,"change","changes")}.`:"Your cart is back to how it was.";if(n==="revert")return Ft({summary:e.summary,before:en(e)},r);if(n==="keep")return Ut({summary:e.summary,before:en(e)},r)}function ir(n){return(n.flag&&Te.get(n.flag.reason))??n.summary}var on="ashiato:shopify:fold",st=/(^|\/)cart\/?$/.test(location.pathname);function tn(){try{let n=localStorage.getItem(on);return n==="open"||n==="folded"?n:null}catch{return null}}function sr(){let n=new CSSStyleSheet;n.replaceSync(`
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
  `),document.adoptedStyleSheets=[...document.adoptedStyleSheets,n],or()}function or(){let n=document.documentElement,e=null,t=new ResizeObserver(()=>{let i=e?.isConnected?Math.round(e.getBoundingClientRect().height):0;i?n.style.setProperty("--ashiato-shopify-below",`${i}px`):n.style.removeProperty("--ashiato-shopify-below")}),r=()=>{let i=document.getElementById("PBarNextFrameWrapper");i!==e&&(e&&t.unobserve(e),e=i,e?t.observe(e):n.style.removeProperty("--ashiato-shopify-below"))};r(),new MutationObserver(r).observe(document.body,{childList:!0})}function Fe(){let n=document.querySelector("aside.ashiato-shopify");n&&(n.hidden=!T.batch&&T.current().length===0)}function nn(){let n=document.body;if(n.querySelector("ashi-announcer")||n.append(document.createElement("ashi-announcer")),!n.querySelector("ashi-review")){let e=document.createElement("aside");e.className="ashiato-shopify",e.setAttribute("aria-label","Your assistant's changes");let t=document.createElement("ashi-review");t.setAttribute("collapsible",""),(st||tn()!=="open")&&t.setAttribute("folded",""),e.dataset.page=st?"cart":"other",e.append(t),sr(),T.addEventListener("batchstart",Fe),T.addEventListener("change",Fe),t.addEventListener("ashi-review-fold",r=>{let{folded:i}=r.detail;try{localStorage.setItem(on,i?"folded":"open")}catch{}}),T.addEventListener("batchend",()=>{let r=T.summary();!st&&tn()===null&&(r.flagged||r.pending||r.failed)&&t.removeAttribute("folded")}),e.addEventListener("click",()=>setTimeout(Yt,0)),n.append(e),Fe()}Je(T,{text:{batch:nr,human:rr,working:"{agent} is changing your cart",title:"{agent} changed your cart",pinned:ir}}),T.addEventListener("human",Yt),T.addEventListener("change",Gt),T.addEventListener("batchend",Gt),T.addEventListener("batchend",()=>{Z=null,J=[],Ee=[]}),document.addEventListener("shopify:cart:lines-update",e=>{er(e)&&e.promise.then(D,D).catch(()=>{})}),D().catch(()=>{window.addEventListener("load",()=>{D().catch(tr)},{once:!0})})}if(G&&!G.failed){G.wrap=n=>{let e=Zt(n);return ct(),e};for(let n of G.queue.splice(0))try{n.resolve(G.orig(Zt(n.tool),n.options))}catch(e){n.reject(e instanceof Error?e:new Error(String(e)))}ct()}else console.warn("[ashiato] No WebMCP hook on this page: agent changes won't be recorded.");document.readyState==="loading"?document.addEventListener("DOMContentLoaded",nn,{once:!0}):nn();globalThis.ashiato=Object.freeze({seen:()=>[...G?.seen??[]],passed:()=>[...G?.passed??[]],late:()=>[...G?.late??[]],wrapped:()=>[...he.keys()],records:()=>T.export(),cart:async()=>{try{return await D()}catch(n){return`error: ${n instanceof Error?n.message:String(n)}`}}});})();

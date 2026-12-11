"use strict";(()=>{function ft(n){let e=[];return n.applied&&e.push(n.final?`${n.applied} change(s) applied. They are final.`:`${n.applied} change(s) applied; the person can undo any of them.`),n.flagged&&e.push(`${n.flagged} flagged for review.`),n.reverted&&e.push(`${n.reverted} change(s) undone by the person. Do not report them as done.`),n.pending&&e.push(`${n.pending} action(s) waiting for the person to confirm on the site. Do not report this as done.`),n.confirmed&&e.push(`${n.confirmed} action(s) confirmed.`),n.failed&&e.push(`${n.failed} action(s) failed after the person confirmed and did not happen. Do not report them as done.`),n.expired&&e.push(`${n.expired} action(s) expired before the person confirmed. Do not report them as done.`),n.declined&&e.push(`${n.declined} action(s) declined by the person. Do not retry without asking.`),e.length?e.join(" "):"No changes applied."}function Re(n){return n===null||typeof n!="object"?JSON.stringify(n)??"null":Array.isArray(n)?`[${n.map(Re).join(",")}]`:`{${Object.entries(n).filter(([,t])=>t!==void 0).sort(([t],[r])=>t<r?-1:t>r?1:0).map(([t,r])=>`${JSON.stringify(t)}:${Re(r)}`).join(",")}}`}var ar=Object.freeze(["done","applied","reverting","reverted","pending","confirming","confirmed","declined","failed","expired"]),dr=Object.freeze(["revert","keep","confirm","decline","revert-all"]),Se=Object.freeze(["read","reversible","irreversible"]),cr=Object.freeze(["change","batchstart","batchend","human","active"]);function Le(n){return Se.includes(n)}function ze(...n){return n.reduce((e,t)=>t&&Se.indexOf(t)>Se.indexOf(e)?t:e,"read")}function ht(n){return n.risk==="reversible"&&(n.before===void 0||n.before===null)?"irreversible":n.risk}var ln=["id","batch","seq","intent","action","risk","summary","beforeText","afterText","flag","status","reviewed","at","expiresAt","reversibleUntil","revertedBy","declinedBy","error"];function pt(n){let e=Object.fromEntries(ln.flatMap(t=>n[t]===void 0?[]:[[t,n[t]]]));return{actor:{kind:n.actor.kind,name:n.actor.name,via:n.actor.via},target:{id:n.target.id,label:n.target.label},...e}}var $e=class extends Error{constructor(){super("timed out")}},gt="This action needs the person to verify on the site.",Fe="Another action on this is still running. Try again when it finishes.",mt="This batch is final: an action in it was confirmed",bt="This can no longer be undone.",un="This can't be undone now.",fn=["applied","reverting","pending","confirming","failed"],hn=["pending","confirming","failed"],Ae=n=>n instanceof Error?n.message:String(n),E=n=>structuredClone(n),G=n=>typeof n=="string"&&n.length>0,ae=n=>typeof n=="number"&&Number.isFinite(n),pn={read:["done"],reversible:["applied","reverting","reverted"],irreversible:["pending","confirming","confirmed","declined","failed","expired"]};function vt(n){if(!Array.isArray(n))throw new Error("refs must be a list of { kind, id }");return n.map(e=>{let{kind:t,id:r}=e??{};if(!G(t)||!G(r))throw new Error("Each of refs needs a non-empty string kind and id");return{kind:t,id:r}})}var te=class extends EventTarget{#t=[];#i=new Set;#n=new Set;#r=new Map;#a=new Map;#e=null;#p=0;#s;#u;#E;#S;#f=!1;constructor(e={}){super(),this.#s=e.now??Date.now,this.#u=e.newId??(()=>crypto.randomUUID()),this.#E=e.verify;let t=e.stepTimeoutMs;if(t!==void 0&&!(Number.isFinite(t)&&t>0))throw new Error("stepTimeoutMs must be a positive number");this.#S=t}get batch(){return this.#e&&E(this.#e)}register(e,t){if(this.#r.has(e))throw new Error(`Action "${e}" is already registered`);if(!Le(t.risk))throw new Error(`Action "${e}" needs a risk: read, reversible or irreversible`);if(t.risk!=="read"&&!t.apply)throw new Error(`Action "${e}" needs apply()`);if(t.risk==="reversible"&&!t.revert)throw new Error(`Action "${e}" is reversible and needs revert()`);if(t.undoForMs!==void 0&&!(ae(t.undoForMs)&&t.undoForMs>=0))throw new Error(`Action "${e}": undoForMs must be a number of milliseconds, 0 or more`);this.#r.set(e,Object.freeze({...t}))}import(e,t={}){if(this.#f)throw new Error("import() runs once per ledger");if(this.#t.length||this.#i.size||this.#e?.running)throw new Error("import() needs a ledger with no records and no running batch");if(!Array.isArray(e))throw new Error("import() takes a list of records");let r=new Set,i=new Set,o=e.map(m=>{let h=this.#L(m);if(r.has(h.id)||i.has(h.seq))throw new Error(`Duplicate record id or seq "${h.id}"`);return r.add(h.id),i.add(h.seq),h}).sort((m,h)=>m.seq-h.seq);if(this.#f=!0,!o.length)return;this.#t=o,this.#p=o.at(-1).seq;let s=o.at(-1),{kind:d,name:c,via:a}=s.actor,l=t.running===!0&&!this.#b(s.batch);this.#e={id:s.batch,intent:s.intent,actor:{kind:d,name:c,via:a},running:l}}#L(e){let t=e??{},r=p=>{throw new Error(`Cannot import record "${String(t.id)}": ${p}`)};(!G(t.id)||!G(t.batch)||!G(t.action))&&r("needs id, batch and action"),Number.isInteger(t.seq)&&t.seq>0||r("needs a positive integer seq");let i=this.#r.get(t.action)??r(`no handler registered for "${t.action}"`);Le(t.risk)||r("unknown risk"),ze(i.risk,t.risk)!==t.risk&&r(`its risk is lower than the "${t.action}" action's`),t.risk==="reversible"&&(t.before===void 0||!i.revert)&&r("a reversible record needs before and a revert()"),pn[t.risk].includes(t.status)||r(`a ${t.risk} record can't be ${String(t.status)}`),(!G(t.summary)||!G(t.target?.id)||typeof t.target?.label!="string")&&r("needs a summary and a target"),(!t.actor||t.actor.kind!=="agent"&&t.actor.kind!=="person"||typeof t.actor.name!="string"||typeof t.actor.via!="string")&&r("needs an actor"),ae(t.at)||r("needs at");for(let p of["expiresAt","reversibleUntil"])t[p]!==void 0&&!ae(t[p])&&r(`${p} must be a time`);for(let p of["revertedBy","declinedBy"])t[p]!==void 0&&t[p]!=="person"&&t[p]!=="cascade"&&r(`unknown ${p}`);let{kind:o,name:s,via:d,operator:c}=t.actor,a=t.status==="reverting"?"applied":t.status==="confirming"?"failed":t.status,l=[t.reversibleUntil,i.undoForMs===void 0?void 0:t.at+i.undoForMs].filter(ae),m=t.risk==="reversible"&&l.length?Math.min(...l):void 0,h=E({id:t.id,batch:t.batch,seq:t.seq,actor:{kind:o,name:s,via:d,operator:c},intent:String(t.intent??""),action:t.action,target:{id:t.target.id,label:t.target.label},before:t.before,after:t.after,risk:t.risk,summary:t.summary,beforeText:t.beforeText,afterText:t.afterText,flag:t.flag&&{reason:String(t.flag.reason)},expiresAt:t.expiresAt,reversibleUntil:m,refs:t.refs===void 0?void 0:vt(t.refs),status:a,reviewed:t.reviewed===!0,at:t.at,revertedBy:t.revertedBy,declinedBy:t.declinedBy,error:t.status==="confirming"?"interrupted":t.error});h.actor.operator===void 0&&delete h.actor.operator;for(let p of Object.keys(h))h[p]===void 0&&delete h[p];return h}startBatch(e,t){this.#e?.running&&this.endBatch();let{kind:r,name:i,via:o}=t;return this.#e={id:this.#u(),intent:e,actor:{kind:r,name:i,via:o},running:!0},this.#h("batchstart",this.#e),E(this.#e)}endBatch(){this.#e?.running&&(this.#e.running=!1,this.#h("batchend",this.#e))}async record(e){let t=this.#e;if(!t?.running)throw new Error("startBatch() before record()");if(this.#b(t.id))throw new Error("This run is final: an action in it was confirmed. startBatch() for a new run.");let r=this.#r.get(e.action);if(!r)throw new Error(`No handler registered for "${e.action}"`);if(e.risk!==void 0&&!Le(e.risk))throw new Error(`Unknown risk "${String(e.risk)}"`);if(e.reversibleUntil!==void 0&&!ae(e.reversibleUntil))throw new Error("reversibleUntil must be a time in milliseconds");let i=ze(r.risk,e.risk,r.escalate?.(E(e))),o=ht({risk:i,before:e.before});o==="reversible"&&!r.revert&&(o="irreversible");let s=r.apply;if(o!=="read"&&!s)throw new Error(`Action "${e.action}" has no apply() for a ${o} call`);let d=r.describe?r.describe(E(e)):{summary:e.summary,beforeText:e.beforeText,afterText:e.afterText};if(!d.summary)throw new Error(`Action "${e.action}" needs a summary`);let c=e.refs===void 0?void 0:vt(e.refs),a=this.#u();if(this.#i.has(a)||this.#t.some(y=>y.id===a))throw new Error(`Duplicate record id "${a}"`);let l=this.#s(),m=[e.reversibleUntil,r.undoForMs===void 0?void 0:l+r.undoForMs].filter(ae),h=o==="reversible"&&m.length?Math.min(...m):void 0,p=E({id:a,batch:t.id,seq:++this.#p,actor:t.actor,intent:t.intent,action:e.action,target:{id:e.target.id,label:e.target.label},before:e.before,after:e.after,risk:o,summary:d.summary,beforeText:d.beforeText,afterText:d.afterText,flag:e.flag&&{reason:e.flag.reason},expiresAt:e.expiresAt,reversibleUntil:h,refs:c,status:o==="read"?"done":o==="reversible"?"applied":"pending",reviewed:!1,at:l});for(let y of Object.keys(p))p[y]===void 0&&delete p[y];if(o==="reversible"){let y=this.#x("record",[p]);if(!y)throw new Error("The person is confirming an action in this run. Wait for it to finish.");this.#i.add(a);try{await this.#o(()=>s(E(p)))}finally{this.#i.delete(a),this.#g(y)}}return this.#A(p),this.#h("change",p),E(p)}async revert(e){let t=this.#d(e,"revert",["applied"]);if(!t.ok)return t;let r=t.record;if(this.#l(r))return{ok:!1,reason:bt};let i=this.#r.get(r.action),o=this.#H(r,i),s=[r,...o.filter(a=>a.status==="applied")].map(a=>a.batch),d=this.#x("revert",[r,...o],s);if(!d)return{ok:!1,reason:Fe};let c=i.canRevert?await this.#v(r,i):null;if(c!==null)return this.#g(d),{ok:!1,reason:c};this.#c(r,"reverting");try{await this.#o(()=>i.revert(E(r)))}catch(a){return this.#g(d),this.#c(r,"applied"),{ok:!1,reason:`Undo failed: ${Ae(a)}`}}return this.#g(d),this.#w(r,o),this.#k({kind:"revert",record:r})}async revertAll(e={}){this.#R();let t=e.batch??this.#e?.id,r=l=>({ok:!1,reason:l,reverted:0});if(t===void 0)return r("Nothing to undo");if(this.#e?.id===t&&this.#e.running)return r("The agent is still working on this run. Try again when it finishes.");if(this.#b(t))return r(mt);let i=this.#t.filter(l=>l.batch===t&&l.status==="applied").reverse().map(l=>({r:l,handler:this.#r.get(l.action),cascade:[]}));if(!i.length)return r("Nothing to undo");for(let l of i)l.cascade=this.#H(l.r,l.handler);let o=i.flatMap(l=>[l.r,...l.cascade]),s=o.filter(l=>l.status==="applied").map(l=>l.batch),d=this.#x("revert",o,s);if(!d)return{ok:!1,reason:Fe,reverted:0};let c=[],a;for(let{r:l,handler:m,cascade:h}of i){if(l.status!=="applied")continue;let p=this.#l(l)?bt:m.canRevert?await this.#v(l,m):null;if(p!==null){a={record:l,reason:p};break}this.#c(l,"reverting");try{await this.#o(()=>m.revert(E(l)))}catch(y){this.#c(l,"applied"),a={record:l,reason:`Undo failed: ${Ae(y)}`};break}c.push(...this.#w(l,h).filter(y=>y.status==="reverted"))}return this.#g(d),c.length&&this.#k({kind:"revert-all",batch:t,records:c,...a&&{failed:a}}),a?{ok:!1,reason:a.reason,reverted:c.length}:{ok:!0,reverted:c.length}}#l(e){return e.reversibleUntil!==void 0&&this.#s()>e.reversibleUntil}async#v(e,t){if(!t.canRevert)return null;try{let r=await this.#o(()=>t.canRevert(E(e)));return r===!0?null:G(r)?r:un}catch(r){return`Undo refused: ${Ae(r)}`}}#w(e,t){e.status="reverted",e.revertedBy="person";let r=[e];for(let i of t)i.status==="applied"&&!this.#b(i.batch)?(i.status="reverted",i.revertedBy="cascade",r.push(i)):(i.status==="pending"||i.status==="failed")&&(i.status="declined",i.declinedBy="cascade",this.#a.delete(i.id),r.push(i));for(let i of r)this.#h("change",i);return r}keep(e){let t=this.#d(e,"keep",["applied"]);if(!t.ok)return t;let r=t.record;return r.flag?r.reviewed?{ok:!1,reason:"Already kept"}:(r.reviewed=!0,this.#h("change",r),this.#k({kind:"keep",record:r})):{ok:!1,reason:"Cannot keep a record that is not flagged"}}challenge(e){let t=this.#d(e,"confirm",["pending","failed"]);if(!t.ok)return t;let r=t.record,i={recordId:r.id,nonce:crypto.randomUUID(),content:Re({action:r.action,target:r.target,after:r.after}),...r.expiresAt!==void 0&&{expiresAt:r.expiresAt}};return this.#a.set(r.id,i),{ok:!0,challenge:E(i)}}async confirm(e,t){let r=this.#E;if(!r)return{ok:!1,reason:"No verifier configured: this ledger cannot confirm."};if(!this.#t.some(h=>h.id===e))return{ok:!1,reason:"No such record"};let i=this.#a.get(e);if(this.#a.delete(e),!i)return{ok:!1,reason:gt};let o=this.#d(e,"confirm",["pending","failed"]);if(!o.ok)return o;let s=o.record,d=this.#x("confirm",[s]);if(!d)return{ok:!1,reason:Fe};let c=s.status;this.#c(s,"confirming");let a=!1,l=!1;try{a=await this.#o(()=>r({record:E(s),challenge:E(i),proof:t}))===!0}catch(h){a=!1,l=h instanceof $e}if(!a)return this.#g(d),this.#c(s,c),{ok:!1,reason:l?"Verification timed out. Try again.":gt};if(this.#C(s))return this.#g(d),this.#c(s,"expired"),{ok:!1,reason:"This action expired before it was confirmed."};try{await this.#o(()=>this.#r.get(s.action).apply(E(s)))}catch(h){return this.#y(s,d,h)}this.#g(d),s.status="confirmed",delete s.error,this.#h("change",s);let m=this.#k({kind:"confirm",record:s});return this.#e?.id===s.batch&&this.endBatch(),m}decline(e){let t=this.#d(e,"decline",["pending","failed"]);if(!t.ok)return t;let r=t.record;return r.declinedBy="person",this.#a.delete(e),this.#c(r,"declined"),this.#k({kind:"decline",record:r})}get(e){let t=this.#t.find(r=>r.id===e);return t&&E(t)}current(){return this.#m().map(E)}summary(){let e=this.#m(),t=r=>e.filter(i=>i.status===r).length;return{applied:t("applied"),reverted:t("reverted"),flagged:e.filter(r=>r.flag&&!r.reviewed&&(r.status==="applied"||r.status==="pending")).length,reads:e.filter(r=>r.risk==="read").length,pending:t("pending")+t("confirming"),confirmed:t("confirmed"),declined:t("declined"),failed:t("failed"),expired:t("expired"),total:e.filter(r=>r.risk==="reversible").length,final:this.#e?this.#b(this.#e.id):!1}}toAgentText(){return ft(this.summary())}export(e={}){let t=e.redact??pt;return(e.batch?this.#t.filter(i=>i.batch===e.batch):this.#m()).map(i=>t(E(i)))}setActive(e){this.#h("active",e)}#m(){this.#R();let e=this.#e?.id;return this.#t.filter(t=>t.batch===e||hn.includes(t.status))}#d(e,t,r){this.#R();let i=this.#t.find(o=>o.id===e);return i?t==="revert"&&this.#b(i.batch)?{ok:!1,reason:mt}:r.includes(i.status)?{ok:!0,record:i}:{ok:!1,reason:`Cannot ${t} a record that is ${i.status}`}:{ok:!1,reason:"No such record"}}#y(e,t,r){return this.#g(t),e.error=Ae(r),this.#c(e,"failed"),{ok:!1,reason:`The action failed: ${e.error}`}}async#o(e){let t=(async()=>e())(),r=this.#S;if(r===void 0)return t;let i,o=new Promise((s,d)=>{i=setTimeout(()=>d(new $e),r)});try{return await Promise.race([t,o])}finally{clearTimeout(i)}}#H(e,t){return t.creates?this.#t.filter(r=>r.seq>e.seq&&r.target.id===e.target.id&&fn.includes(r.status)&&!(r.status==="applied"&&this.#b(r.batch))):[]}#x(e,t,r=t.map(i=>i.batch)){let i={kind:e,records:new Set(t.map(s=>s.id)),batches:new Set(r)},o=(s,d)=>s.kind==="confirm"&&d.kind!=="confirm"&&[...s.batches].some(c=>d.batches.has(c));for(let s of this.#n)if([...i.records].some(d=>s.records.has(d))||o(i,s)||o(s,i))return null;return this.#n.add(i),i}#g(e){this.#n.delete(e)}#b(e){return this.#t.some(t=>t.batch===e&&t.status==="confirmed")}#C(e){return e.expiresAt!==void 0&&this.#s()>e.expiresAt}#R(){for(let e of this.#t)(e.status==="pending"||e.status==="failed")&&this.#C(e)&&(this.#a.delete(e.id),this.#c(e,"expired"))}#A(e){let t=this.#t.findIndex(r=>r.seq>e.seq);t===-1?this.#t.push(e):this.#t.splice(t,0,e)}#c(e,t){e.status=t,this.#h("change",e)}#k(e){return this.#h("human",e),{ok:!0}}#h(e,t){this.dispatchEvent(new CustomEvent(e,{detail:E(t)}))}};var yt="default",he=new Map,He=new EventTarget;function Ue(n,e={}){let t=e.name??yt;he.get(t)?.off();let r=o=>{i.active=o.detail??null},i={source:n,ledger:n instanceof te?n:null,options:Object.freeze({...e}),active:null,off:()=>n.removeEventListener("active",r)};return n.addEventListener("active",r),he.set(t,i),He.dispatchEvent(new CustomEvent("swap",{detail:t})),()=>{he.get(t)===i&&(i.off(),he.delete(t),He.dispatchEvent(new CustomEvent("swap",{detail:t})))}}var Me=n=>n.getAttribute("ledger")||yt;function ne(n,e,t){let r=Me(n),i,o=c=>{i&&t(i,c)},s=()=>{for(let c of e)i?.source.removeEventListener(c,o);i=he.get(r);for(let c of e)i?.source.addEventListener(c,o);t(i??null)},d=c=>{c.detail===r&&s()};return He.addEventListener("swap",d),s(),()=>{He.removeEventListener("swap",d);for(let c of e)i?.source.removeEventListener(c,o);i=void 0}}var gn=["batchend","human"],mn="ashi-announcer-region",bn=700,ge=(n,e,t)=>n===1?e:t;function xt(n,e){let t=[n.applied?`${e.actor.name} made ${n.applied} ${ge(n.applied,"change","changes")}.`:`${e.actor.name} made no changes.`];return n.flagged&&t.push(`${n.flagged} ${ge(n.flagged,"needs","need")} a look.`),n.pending&&t.push(`${n.pending} ${ge(n.pending,"action is","actions are")} waiting for you to confirm.`),n.failed&&t.push(`${n.failed} ${ge(n.failed,"action","actions")} didn't go through.`),t.join(" ")}function re(n,e,t){if(t?.kind==="revert-all"){let i=t.records.length,o=t.failed?` Couldn't undo ${t.failed.record.summary}.`:"";return`Undid ${i} ${ge(i,"change","changes")}.${o}`}return n==="revert-all"?"Undone: all changes.":`${{revert:"Undone",keep:"Kept",confirm:"Confirmed",decline:"Declined"}[n]}: ${e.summary}.`}function wt(n,e,t){if(n==="revert-all")return`Undo all didn't run: ${e}`;let r=n==="revert"?"Couldn't undo":"Couldn't keep";return t?`${r}: ${t.summary}. ${e}`:`${r}. ${e}`}var vn=600,yn=2e3,xn="[aria-live]:not([aria-live=off]), [role=status], [role=alert], [role=log]",pe=new Map,Oe=new Set,me=class extends HTMLElement{static observedAttributes=["politeness","ledger"];#t=null;#i;#n=null;#r=[];#a=-1/0;#e=null;#p;#s=!1;#u=null;connectedCallback(){this.#u=this.ownerDocument,this.#u.addEventListener("ashi-review-refused",this.#L),this.#e=new MutationObserver(e=>{for(let t of e){let i=(t.target instanceof Element?t.target:t.target.parentElement)?.closest(xn);if(i&&!this.contains(i)){this.#a=performance.now();return}}}),this.#e.observe(this.#u.documentElement,{subtree:!0,childList:!0,characterData:!0}),this.#f()}disconnectedCallback(){this.#u?.removeEventListener("ashi-review-refused",this.#L),this.#u=null,this.#e?.disconnect(),this.#e=null,this.#i?.(),this.#i=void 0,this.#w(),this.#n?.remove(),this.#n=null,this.#t=null,clearTimeout(this.#p),this.#s=!1,this.#r=[]}attributeChangedCallback(e){this.isConnected&&(e==="ledger"?this.#f():this.#m())}say(e){this.#S({message:e})}#E(e){this.#S({message:e,person:performance.now()})}#S(e){!e.message||!this.#l()||(this.#r.push(e),this.#y())}#f(){this.#i?.(),this.#i=ne(this,gn,(e,t)=>{if(!t){this.#w(),this.#t=e,this.#v();return}if(!(!e||!this.#l()))if(t.type==="batchend"){let r=t.detail;this.say((e.options.announce?.batch??xt)(e.source.summary(),r))}else{let r=t.detail,i=r.kind==="revert-all"?r.records[0]:r.record;this.#E((e.options.announce?.human??re)(r.kind,i,r))}})}#L=e=>{let t=this.#t,r=e.composedPath()[0];if(!t||!(r instanceof Element)||r.localName!=="ashi-review"||Me(r)!==Me(this))return;let i=e.detail,o=i.id===void 0?void 0:t.source.get(i.id);this.#E((t.options.announce?.refused??wt)(i.kind,i.reason,o))};#l(){let e=this.#t?.source;return!e||pe.get(e)===this}#v(){let e=this.#t?.source,t=e&&pe.get(e);if(e&&t&&t!==this){Oe.add(this),this.#n?.remove(),this.#n=null,console.warn("ashiato: a second <ashi-announcer> for the same ledger stays silent. A page has one live region.");return}e&&pe.set(e,this),Oe.delete(this),this.#m()}#w(){Oe.delete(this);let e=this.#t?.source;if(!(!e||pe.get(e)!==this)){pe.delete(e);for(let t of Oe)if(t.#t?.source===e){t.#v();break}}}#m(){if(!this.#l())return;this.#n||(this.#n=document.createElement("div"),this.#n.className=mn,this.#n.setAttribute("aria-atomic","true"),this.append(this.#n));let e=this.getAttribute("politeness")==="assertive";this.#n.setAttribute("role",e?"alert":"status"),this.#n.setAttribute("aria-live",e?"assertive":"polite")}#d(){let e=Number(this.getAttribute("min-gap-ms"));return Number.isFinite(e)&&e>=0&&this.hasAttribute("min-gap-ms")?e:bn}#y(){if(this.#s||!this.#r.length||!this.#n)return;let e=this.#r[0];if(e.person!==void 0){let o=performance.now(),s=Math.min(this.#a+vn-o,e.person+yn-o);if(s>0){this.#s=!0,this.#p=setTimeout(()=>{this.#s=!1,this.#y()},s);return}}this.#s=!0;let{message:t}=this.#r.shift(),r=this.#n,i=()=>{r.textContent=t,this.dispatchEvent(new CustomEvent("ashi-announce",{detail:t,bubbles:!0,composed:!0}))};r.textContent===t?(r.textContent="",setTimeout(i,20)):i(),this.#p=setTimeout(()=>{this.#s=!1,this.#y()},this.#d())}};function J(n,e,t,r){try{r?n.states.add(t):n.states.delete(t)}catch{}e.toggleAttribute(`data-state-${t}`,r)}var wn=["change","active","batchstart","batchend"];var kt="ashi-mark-badge",Ie=class extends HTMLElement{static observedAttributes=["target","ledger","badge"];#t=this.attachInternals();#i=null;#n;connectedCallback(){this.#r()}disconnectedCallback(){this.#n?.(),this.#n=void 0}attributeChangedCallback(e){this.isConnected&&(e==="ledger"?this.#r():this.#a())}#r(){this.#n?.(),this.#n=ne(this,wn,e=>{this.#i=e,this.#a()})}#a(){let e=this.getAttribute("target"),t=this.#i,r=t&&e?t.source.current().filter(a=>a.target.id===e&&a.risk!=="read"&&a.status==="applied"):[],i=r.length>0,o=r.some(a=>a.flag&&!a.reviewed),s=i&&!o&&r.some(a=>a.flag&&a.reviewed);J(this.#t,this,"agent-applied",i&&!o),J(this.#t,this,"agent-flagged",o),J(this.#t,this,"reviewed",s),J(this.#t,this,"agent-active",!!e&&t?.active?.id===e);let d=this.querySelector(`:scope > .${kt}`);if(!i||this.getAttribute("badge")==="none"){d?.remove();return}d||(d=document.createElement("span"),d.className=kt,this.append(d));let c=t?.options.markText?.(r)||"Changed by agent";d.textContent=c+(o?" \xB7 check this":s?" \xB7 you kept this":"")}};var kn=String.raw,Tn=["change","batchstart","batchend"],be=(n,e,t)=>`${n} ${n===1?e:t}`,Tt=(n,e)=>n.reversibleUntil!==void 0&&e>n.reversibleUntil,En=2**31-1,Cn=5,ve={title:(n,e)=>{let t=n.applied+n.reverted,r=n.pending+n.failed;return e.running?`${e.actor.name} is working`:t===0?r?`${e.actor.name} prepared ${be(r,"action","actions")} for you`:`${e.actor.name} didn't change anything`:n.applied===0?n.reverted===1?"You undid the change":`You undid all ${n.reverted} changes`:`${e.actor.name} made ${be(t,"change","changes")}`},empty:"Nothing changed yet",pinTitle:"Needs you",reads:n=>`Looked around ${be(n.length,"time","times")}`,pinned:n=>n.summary,reversibleNote:"You can undo any of these.",finalNote:"These changes are final.",finalItem:"Can't be undone now",gateNote:()=>"Only you can do this.",declinedNote:()=>"You declined this.",gotoLabel:()=>"Review and confirm",harnessLink:()=>"Confirm on the site",siteLink:()=>"Review and undo on the site"};function Ct(n){return[n.applied&&be(n.applied,"change","changes"),n.flagged&&`${n.flagged} to check`,n.pending&&`${n.pending} waiting for you`,n.failed&&`${n.failed} didn't go through`].filter(Boolean).join(", ")}function Rn(n){let e=Ct(n),t=n.reverted&&n.applied?`You undid ${n.reverted}.`:"";return[e&&`${e}.`,t].filter(Boolean).join(" ")}var Sn=kn`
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
`,Ne,Ln=()=>(Ne||(Ne=new CSSStyleSheet,Ne.replaceSync(Sn)),Ne),f=(n,e="",t="")=>{let r=document.createElement(n);return e&&(r.className=e),t&&(r.textContent=t),r},An=(n,e)=>!n||!n.includes("{id}")?n:/^[\w-]{1,100}$/.test(e)?n.replace("{id}",e):null,x=(n,e)=>{n.hidden=!e},w=(n,e)=>{n.textContent!==e&&(n.textContent=e)},de=(n,e)=>{n.getAttribute("aria-label")!==e&&n.setAttribute("aria-label",e)};function Et(n,e,t){if(e.parentNode===n&&e.nextElementSibling===t)return;let r=n.moveBefore;if(r&&e.isConnected&&n.isConnected)try{r.call(n,e,t);return}catch{}n.insertBefore(e,t)}var ye=class extends HTMLElement{static observedAttributes=["surface","confirm","confirm-href","heading-level","ledger","actions","review-href","collapsible","folded"];#t=this.attachInternals();#i=this.attachShadow({mode:"open"});#n=null;#r=ve;#a;#e=new Map;#p=new Map;#s=new Map;#u=null;#E=new Set;#S=re;#f=new Map;#L;#l;#v;#w;#m;#d;#y;#o;#H;#x;#g;#b;#C;#R;#A;#c;#k;#h;#T;#$;constructor(){super(),this.#i.adoptedStyleSheets=[Ln()],this.#N(),this.#i.addEventListener("click",e=>{e.target.closest("[data-act=fold]")?this.#q():this.#j(e)})}connectedCallback(){this.#I()}disconnectedCallback(){this.#a?.(),this.#a=void 0,clearTimeout(this.#L)}attributeChangedCallback(e,t,r){t!==r&&(e==="heading-level"&&this.#N(),e==="folded"&&this.#o&&this.#P(),this.isConnected&&(e==="ledger"?this.#I():this.#M()))}#I(){this.#a?.(),this.#a=ne(this,Tn,e=>{let t=e?.source??null;this.#n=t,this.#r={...ve,...$n(e?.options.review)},this.#S=e?.options.announce?.human??re,this.#M()})}#_(){let e=Math.trunc(Number(this.getAttribute("heading-level")));return e>=1&&e<=6?e:2}#N(){let e=this.#_(),t=(o,s)=>f(`h${Math.min(o,6)}`,s);this.#l=f("section","panel"),this.#l.part.add("panel"),this.#v=f("div","top"),this.#w=f("header","head"),this.#w.part.add("header"),this.#m=f("span","intent"),this.#d=t(e,"title"),this.#d.id="ashi-review-title",this.#d.tabIndex=-1,this.#l.setAttribute("aria-labelledby",this.#d.id),this.#y=f("p","sub"),this.#o=f("button","fold"),this.#o.type="button",this.#o.dataset.act="fold",this.#H=f("span","fold-text");let r=f("span","chevron");r.setAttribute("aria-hidden","true"),this.#o.append(this.#H,r),this.#w.append(this.#o,this.#m,this.#d,this.#y),this.#x=f("div","pin"),this.#x.part.add("pin"),this.#g=t(e+1,"pin-title"),this.#b=f("ul","pin-list"),this.#x.append(this.#g,this.#b),this.#v.append(this.#w,this.#x),this.#C=f("div","trail-box"),this.#C.part.add("group"),this.#R=f("ol","trail"),this.#C.append(this.#R),this.#A=f("li","working");let i=f("span","dots");i.setAttribute("aria-hidden","true"),i.append(f("i"),f("i"),f("i")),this.#A.append(f("span","words","Still working"),i),this.#c=f("div","foot"),this.#k=f("span"),this.#h=f("span","error"),this.#T=f("button","","Undo all"),this.#T.dataset.act="undo-all",this.#$=f("a","site"),this.#$.dataset.act="site",this.#c.append(this.#k,this.#h,this.#$,this.#T),this.#l.append(this.#v,this.#C,this.#c),this.#i.replaceChildren(this.#l),this.#M()}#q(){let e=!this.hasAttribute("folded");this.toggleAttribute("folded",e),this.dispatchEvent(new CustomEvent("ashi-review-fold",{detail:{folded:e},bubbles:!0,composed:!0}))}#P(){this.hasAttribute("folded")&&this.#i.activeElement&&this.#i.activeElement!==this.#o&&this.#o.focus({preventScroll:!0})}async#j(e){let t=e.target.closest("[data-act]"),r=this.#n;if(!t||!r||t.tagName==="A")return;let{act:i,id:o}=t.dataset;if(i==="goto"&&o)return this.#z(o);if(i==="pin"&&o)return this.#F(o);let s=i==="undo"&&o?"revert":i==="keep"&&o?"keep":i==="undo-all"?"revert-all":null;if(!s)return;let d=o??"undo-all",c={control:t,row:d};this.#E.add(c);let a;try{a=s==="revert"?await r.revert(o):s==="keep"?await r.keep(o):await r.revertAll()}catch(m){a={ok:!1,reason:m instanceof Error?m.message:String(m)}}finally{this.#E.delete(c)}let l=!a.ok&&s==="revert-all"&&(a.reverted??0)>0;if(a.ok?this.#f.delete(d):this.#f.set(d,(l?"Undid some, then stopped":{revert:"Couldn't undo",keep:"Couldn't keep","revert-all":"Couldn't undo all"}[s])+`: ${a.reason}`),this.#M(),!a.ok&&!l){let m=s==="revert-all"?{kind:s,reason:a.reason}:{kind:s,id:o,reason:a.reason};this.dispatchEvent(new CustomEvent("ashi-review-refused",{detail:m,bubbles:!0,composed:!0}))}}refresh(){this.#M()}#z(e){let t=this.getAttribute("confirm"),r=this.getRootNode(),i=t?r.getElementById?.(t)??document.getElementById(t):null;if(i){i.focus();return}this.dispatchEvent(new CustomEvent("ashi-review-goto",{detail:{id:e},bubbles:!0,composed:!0,cancelable:!0}))}#F(e){let t=this.#e.get(e)?.li;if(!t)return;let r=matchMedia("(prefers-reduced-motion: reduce)").matches,i=getComputedStyle(this.#v).position==="sticky"?this.#v.getBoundingClientRect().height:0,o=t.getBoundingClientRect().top-this.#l.getBoundingClientRect().top;this.#l.scrollTo({top:this.#l.scrollTop+o-i-8,behavior:r?"auto":"smooth"}),t.focus({preventScroll:!0})}#U(e){let t=f("li","item");t.dataset.id=e,t.tabIndex=-1,t.part.add("item");let r=f("span","lead");t.addEventListener("focusout",S=>{S.target===t&&w(r,"")});let i=f("div","body"),o=f("bdi","what"),s=f("div","diff"),d=f("bdi","before");d.part.add("before");let c=f("span","arrow","\u2192");c.setAttribute("aria-hidden","true");let a=f("bdi","after");a.part.add("after"),s.append(d,c,a);let l=f("bdi","reason"),m=f("div","error"),h=f("span","badge");i.append(o,s,l,m,h);let p=f("div","actions");p.part.add("action");let y=f("span","note"),A=f("button","","Keep");A.dataset.act="keep",A.dataset.id=e;let H=f("button","","Undo");H.dataset.act="undo",H.dataset.id=e;let R=f("button");R.dataset.act="goto",R.dataset.id=e;let M=f("a");return p.append(y,A,H,R,M),t.append(r,i,p),{li:t,lead:r,what:o,diff:s,before:d,arrow:c,after:a,reason:l,error:m,badge:h,note:y,keep:A,undo:H,goto:R,link:M}}#K(){let e=f("li","step");e.part.add("reads");let t=f("span","dots");t.setAttribute("aria-hidden","true");let r=f("bdi","words");return e.append(r,t),{li:e,words:r,dots:t}}#J(e){let t=f("li"),r=f("span","pin-glyph");r.part.add("pin-glyph"),r.setAttribute("aria-hidden","true");let i=f("button","pin-entry");i.type="button",i.dataset.act="pin",i.dataset.id=e;let o=f("span","tag");return t.append(r,i,o),{li:t,glyph:r,button:i,tag:o}}#W(e){let t=[];for(let r of e){let i=t.at(-1);r.risk!=="read"?t.push({kind:"record",record:r}):i?.kind==="reads"?i.reads.push(r):t.push({kind:"reads",reads:[r]})}return t}#M(){let e=this.#n,t=this.#r,r=e?.batch??null;J(this.#t,this,"running",!!r?.running);let i=this.#i.activeElement,o=i?.closest("li[data-id]"),s=i?.dataset.act,d=s==="keep"?this.#D():(s==="undo"||s==="undo-all")&&this.#O();if(i&&d&&(s!=="undo-all"&&o?o.focus({preventScroll:!0}):this.#d.focus({preventScroll:!0}),i=this.#i.activeElement,o=i?.closest("li[data-id]")),clearTimeout(this.#L),!e||!r){J(this.#t,this,"has-flagged",!1);for(let u of this.#e.values())u.li.remove();for(let u of this.#p.values())u.li.remove();for(let u of this.#s.values())u.li.remove();this.#e.clear(),this.#p.clear(),this.#s.clear(),this.#u=null,w(this.#d,t.empty),x(this.#m,!1),x(this.#y,!1),this.#B(null,null);for(let u of[this.#x,this.#C,this.#c])x(u,!1);return}r.id!==this.#u&&(this.#u=r.id,this.#f.clear());let c=e.current(),a=c.filter(u=>u.risk!=="read"),l=e.summary(),m=u=>u.risk==="reversible"&&!!u.flag&&!u.reviewed&&(u.status==="applied"||u.status==="reverting"),h=(u,v)=>u.seq-v.seq,p=a.filter(m),A=[...a.filter(u=>u.risk==="irreversible"&&(u.status==="pending"||u.status==="failed")).sort(h),...p.sort(h)];J(this.#t,this,"has-flagged",p.length>0),w(this.#m,r.intent??""),x(this.#m,!!r.intent),w(this.#d,t.title(l,r));let H=Rn(l);w(this.#y,H),x(this.#y,!!H),this.#B(r,l);let R=Date.now(),M=new Map;for(let u of a)M.set(u.summary,(M.get(u.summary)??0)+1);let S=new Map,Z=new Map(a.map(u=>{if(M.get(u.summary)<2)return[u.id,u.summary];let v=(S.get(u.summary)??0)+1;return S.set(u.summary,v),[u.id,`${u.summary} (${v})`]})),U=new Set,Y=new Set,_=this.#R.firstElementChild,$=u=>{u!==_&&Et(this.#R,u,_),_=u.nextElementSibling};for(let u of this.#W(c))if(u.kind==="record"){let v=u.record;U.add(v.id);let b=this.#e.get(v.id);b||(b=this.#U(v.id),this.#e.set(v.id,b)),this.#Q(b,v,Z.get(v.id),l,m(v),R,a),$(b.li)}else{let v=u.reads[0].id;Y.add(v);let b=this.#p.get(v);b||(b=this.#K(),this.#p.set(v,b)),w(b.words,t.reads(u.reads));let K=Math.min(u.reads.length,Cn);b.dots.childElementCount!==K&&b.dots.replaceChildren(...Array.from({length:K},()=>f("i"))),$(b.li)}r.running?$(this.#A):this.#A.isConnected&&this.#A.remove();for(let[u,v]of this.#e)U.has(u)||(v.li.remove(),this.#e.delete(u));for(let[u,v]of this.#p)Y.has(u)||(v.li.remove(),this.#p.delete(u));x(this.#C,this.#R.childElementCount>0),this.#V(A);let g=a.filter(u=>u.status==="applied"&&u.batch===r.id),k=[...g].reverse().findIndex(u=>Tt(u,R)),N=k===-1?g.length:k,q=!r.running&&N>0,B=Math.min(...g.map(u=>u.reversibleUntil??1/0).filter(u=>u>=R));Number.isFinite(B)&&(this.#L=setTimeout(()=>this.#M(),Math.min(B-R+1,En)));let oe=this.#O();oe&&this.#T.isConnected?this.#T.remove():!oe&&!this.#T.isConnected&&this.#c.append(this.#T);let L=this.getAttribute("review-href");L&&(this.#$.getAttribute("href")!==L&&this.#$.setAttribute("href",L),w(this.#$,t.siteLink(l))),x(this.#$,!!L),x(this.#c,q||!!L),w(this.#k,l.final?t.finalNote:t.reversibleNote),x(this.#k,q&&!oe),x(this.#T,q&&!l.final&&N>1),w(this.#h,this.#f.get("undo-all")??""),x(this.#h,this.#f.has("undo-all")),de(this.#T,`Undo all ${be(N,"change","changes")}`),this.#Y(i,o)}#V(e){let t=new Set,r=this.#b.firstElementChild;for(let i of e){t.add(i.id);let o=this.#s.get(i.id);o||(o=this.#J(i.id),this.#s.set(i.id,o));let s=i.risk==="irreversible",d=this.#r.pinned(i);w(o.button,d),o.glyph.classList.toggle("gate",s),o.glyph.part.toggle("pin-gate",s),w(o.tag,s?i.status==="failed"?"Didn't go through":"Waiting for you":""),x(o.tag,s),o.li!==r&&Et(this.#b,o.li,r),r=o.li.nextElementSibling}for(let[i,o]of this.#s)t.has(i)||(o.li.remove(),this.#s.delete(i));w(this.#g,this.#r.pinTitle),x(this.#x,e.length>0)}#B(e,t){let r=!!e&&this.hasAttribute("collapsible")&&this.hasAttribute("folded");if(this.#l.classList.toggle("folded",r),!e||!t||!this.hasAttribute("collapsible")){x(this.#o,!1);return}x(this.#o,!0);let i=Ct(t),o=`${e.actor.name}'s changes${i?`: ${i}`:""}`;w(this.#H,o),de(this.#o,o),this.#o.setAttribute("aria-expanded",String(!r))}#Y(e,t){if(!e)return;if(e.isConnected&&e.checkVisibility()){this.#i.activeElement!==e&&e.focus({preventScroll:!0});return}this.#X(e,t)&&(t?.isConnected?(this.#G(t,e.dataset.act),t.focus({preventScroll:!0})):this.#d.focus({preventScroll:!0}))}#G(e,t){let r=e.dataset.id,i=t==="undo"?"revert":t==="keep"?"keep":null,o=r?this.#n?.current().find(c=>c.id===r):void 0,s=r?this.#e.get(r):void 0;if(!i||!o||!s)return;let d=this.#S(i,o,{kind:i,record:o});w(s.lead,d)}#X(e,t){if(!e)return!1;for(let r of this.#E)if(r.control===e||(r.row==="undo-all"?e===this.#T:t?.dataset.id===r.row))return!0;return!1}#O(){return this.getAttribute("actions")==="none"}#D(){return this.#O()||this.getAttribute("actions")==="undo"}#Q(e,t,r,i,o,s,d){let c=this.#r,a=this.getAttribute("surface")==="harness",l=t.risk==="irreversible";a&&e.goto.isConnected?e.goto.remove():!a&&!e.goto.isConnected&&e.link.before(e.goto);let m=this.#O(),h=this.#D();h&&e.keep.isConnected?e.keep.remove():!h&&!e.keep.isConnected&&e.note.after(e.keep),m&&e.undo.isConnected?e.undo.remove():!m&&!e.undo.isConnected&&(e.keep.isConnected?e.keep:e.note).after(e.undo);let p=i.final&&t.batch===this.#u||Tt(t,s),y=l?"gate":t.status==="reverted"?"reverted":o?"flagged":t.reviewed?"kept":"",A=y?`item ${y}`:"item";e.li.className!==A&&(e.li.className=A),e.li.part.toggle("item-flagged",o),e.li.part.toggle("item-gate",l);let H=!y&&(t.status==="applied"||t.status==="reverting"),R=t.action.replace(/[^\w-]/g,"-");e.li.part.toggle(`change-${R}`,H),e.li.dataset.status=t.status,w(e.what,r),w(e.before,t.beforeText??""),w(e.after,t.afterText??""),x(e.before,!!t.beforeText),x(e.arrow,!!t.beforeText&&!!t.afterText),x(e.after,!!t.afterText),x(e.diff,!!(t.beforeText||t.afterText)),w(e.reason,t.flag?.reason??""),x(e.reason,o&&!!t.flag),t.status!=="applied"&&this.#f.delete(t.id),w(e.error,this.#f.get(t.id)??""),x(e.error,this.#f.has(t.id));let M=l?[t.status==="pending"||t.status==="failed"?"Needs you. Can't be undone.":"Can't be undone.",t.batch===this.#u?"":"From an earlier visit."].filter(Boolean).join(" "):t.status==="reverted"?"Undone":o?"Check this":t.reviewed?"You kept this":"";w(e.badge,M),x(e.badge,!!M);let S="",Z=!1,U=!1,Y=!1,_=!1;if(l)if(t.status==="pending"||t.status==="failed"){S=(t.status==="failed"&&t.error?`It didn't go through: ${t.error}. `:"")+c.gateNote(t);let $=An(this.getAttribute("confirm-href"),t.id);a?_=!!$:Y=!0,_&&e.link.getAttribute("href")!==$&&e.link.setAttribute("href",$)}else S={confirming:"Checking\u2026",confirmed:"Confirmed.",expired:"This expired before it was confirmed."}[t.status]??(t.declinedBy==="cascade"?"Cancelled because you undid a change it needed.":c.declinedNote(t,d));else t.status==="applied"?(p?S=c.finalItem:U=!m,Z=o&&!h):t.status==="reverting"&&(S="Undoing\u2026");if(w(e.note,S),x(e.note,!!S),x(e.keep,Z),x(e.undo,U),x(e.goto,Y),x(e.link,_),Z&&de(e.keep,`Keep: ${r}`),U&&de(e.undo,`Undo: ${r}`),Y){let $=c.gotoLabel(t);w(e.goto,$),de(e.goto,`${$}: ${r}`)}if(_){let $=c.harnessLink(t);w(e.link,$),de(e.link,`${$}: ${r}`)}}};function $n(n){return Object.fromEntries(Object.entries(n??{}).filter(([,e])=>e!==void 0))}var Hn=String.raw,Mn=Hn`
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
`,Rt=!1;function St(n=document){if(Rt)return;Rt=!0;let e=new CSSStyleSheet;e.replaceSync(Mn),n.adoptedStyleSheets=[...n.adoptedStyleSheets,e]}function On(n=customElements){n.get("ashi-mark")||n.define("ashi-mark",Ie),n.get("ashi-announcer")||n.define("ashi-announcer",me),n.get("ashi-review")||n.define("ashi-review",ye),St()}On();var In="Applied, can be undone.",Nn="Waiting for the person to confirm on the site. Do not report this as done.",Bn="Nothing was changed.",Dn="The read failed.",_n="Read. Nothing was changed.",qn="The change was applied anyway; the person can undo it.",Lt="This tool is no longer offered on this page.",xe=n=>n instanceof Error?n.message:String(n),At=n=>typeof n=="string"?n:JSON.stringify(n)??"",Pn=n=>typeof n=="object"&&n!==null&&!Array.isArray(n);function $t(n){if(n==null)return{content:[],isError:!1};if(typeof n=="object"&&Array.isArray(n.content)){let e=n,r={content:e.content.map(i=>{let o=i;return o?.type==="text"&&typeof o.text=="string"?{type:"text",text:o.text}:{type:"text",text:At(i)}}),isError:e.isError===!0};return Pn(e.structuredContent)&&(r.structuredContent=e.structuredContent),r}return{content:[{type:"text",text:At(n)}],isError:!1}}var ce=(...n)=>n.filter(Boolean).map(e=>({type:"text",text:e})),we=n=>({content:ce(n,Bn),isError:!0});function Ht(n,e){return e.structuredContent&&(n.structuredContent=e.structuredContent),e.isError&&(n.isError=!0),n}function jn(){let n=globalThis,e=n.document?.modelContext??n.navigator?.modelContext;return typeof e?.registerTool=="function"?e:void 0}var Mt={read:0,reversible:1,irreversible:2};function zn(n,e,t,r){if(t?.readOnlyHint===!0&&(t.destructiveHint===!0||t.consequentialHint===!0)){let s=t.consequentialHint===!0?"consequentialHint":"destructiveHint";throw new Error(`Tool "${n}": readOnlyHint: true contradicts ${s}: true. Fix the annotations.`)}if(e===void 0){if(!(!!t&&(t.readOnlyHint!==void 0||t.destructiveHint!==void 0||t.consequentialHint!==void 0)))throw new Error(`Tool "${n}" needs a risk, or annotations that imply one (readOnlyHint, destructiveHint, consequentialHint)`);if(t.readOnlyHint===!0)e="read";else return t.destructiveHint===!1&&t.consequentialHint!==!0&&r?"reversible":"irreversible"}if(e==="read"&&t?.destructiveHint!==void 0)throw new Error(`Tool "${n}": risk "read" would lower destructiveHint: ${t.destructiveHint}, which only a tool that changes things carries. Fix the risk or the annotations.`);let i=t?.consequentialHint===!0?"consequentialHint: true":t?.readOnlyHint===!1?"readOnlyHint: false":void 0,o=t?.consequentialHint===!0?"irreversible":i?"reversible":void 0;if(i&&o&&Mt[e]<Mt[o])throw new Error(`Tool "${n}": risk "${e}" would lower ${i}. Fix the risk or the annotations.`);return e}function Fn(n,e){if(n==="read")return{...e,readOnlyHint:!0};let t={...e};return t.readOnlyHint&&(t.readOnlyHint=!1),n==="irreversible"&&Object.assign(t,{consequentialHint:!0,destructiveHint:!0}),t}function Ot(n,e={}){let t=e.actor??{kind:"agent",name:"Browser agent",via:"webmcp"},r=e.intent??"Agent session",i=e.idleMs??45e3,o=[],s=new Set,d=null,c=0,a,l=0,m=()=>{l++};n.addEventListener("active",m);let h,p=!1,y=()=>{p=!0,clearTimeout(a),n.removeEventListener("active",m)},A=()=>{let g=n.batch;return!!g?.running&&g.id===d},H=()=>{c++,clearTimeout(a),n.batch?.running||(d=n.startBatch(r,t).id)},R=[],M=()=>{if(c--,c>0)return;let g=R;R=[],g.forEach(k=>k()),A()&&S()},S=()=>{clearTimeout(a),a=setTimeout(()=>{A()&&c===0&&n.endBatch()},i)},Z=()=>{let g=n.batch;return p||!g?.running||g.actor.kind!==t.kind||g.actor.name!==t.name||g.actor.via!==t.via?!1:(d=g.id,c===0&&S(),!0)},U=g=>{if(s.has(g.name))throw new Error(`Tool "${g.name}" is already wrapped`);return s.add(g.name),o.push(g),g};function Y(g,k){if(s.has(g.name))throw new Error(`Tool "${g.name}" is already wrapped`);let N=k.action??g.name,q=zn(g.name,k.risk,g.annotations,!!k.revert);n.register(N,{risk:q,creates:k.creates,escalate:k.escalate,revert:k.revert,undoForMs:k.undoForMs,canRevert:k.canRevert,apply:async u=>{let v=u.status==="applied"?h:void 0;h=void 0;let b=await g.execute(u.after,{...v?.options,record:u});v&&(v.result=b)}});let B=async(u,v)=>{if(p)return we(Lt);let b,K;try{if(b=k.describe(u),K=k.after?k.after(u):u??null,!b||typeof b.summary!="string"||!b.target)throw new Error("This call could not be described.")}catch(se){return we(xe(se))}let ee={action:N,target:b.target,after:K,summary:b.summary};b.before!==void 0&&(ee.before=b.before),b.beforeText!==void 0&&(ee.beforeText=b.beforeText),b.afterText!==void 0&&(ee.afterText=b.afterText),b.flag&&(ee.flag=b.flag),b.expiresAt!==void 0&&(ee.expiresAt=b.expiresAt),b.refs&&(ee.refs=b.refs);let an={id:b.target.id,label:b.target.label};try{H()}catch(se){return c--,we(xe(se))}n.setActive(an);let dn=l;try{let se={options:v},ut;h=se;try{ut=n.record(ee)}finally{h=void 0}let Ce;try{Ce=await ut}catch(P){return we(xe(P))}if(Ce.status==="done"){let P;try{P=$t(await g.execute(K,{...v,record:Ce}))}catch(cn){return{content:ce(xe(cn),Dn),isError:!0}}return Ht({content:P.content.length?P.content:ce(_n)},P)}if(Ce.status==="applied"){let P=$t(se.result);return Ht({content:[...P.content,...ce(P.isError?qn:In)]},P)}return{content:ce(Nn)}}finally{l===dn&&n.setActive(null),M()}},oe=Fn(q,g.annotations),L={name:g.name,description:g.description,annotations:oe,execute:B};return g.title!==void 0&&(L.title=g.title),g.inputSchema!==void 0&&(L.inputSchema=g.inputSchema),g.outputSchema!==void 0&&(L.outputSchema=g.outputSchema),U(Object.freeze(L))}function _(g){return U(Object.freeze({...g,inputSchema:{type:"object",properties:{}},annotations:{readOnlyHint:!0},execute:async()=>p?we(Lt):(c>0&&await new Promise(k=>R.push(k)),A()&&(clearTimeout(a),n.endBatch()),{content:ce(n.toAgentText())})}))}async function $(g,k={}){let N={registered:[],failed:[]},q=jn(),{signal:B}=k;return B?.aborted?(y(),N):(B?.addEventListener("abort",y,{once:!0}),q&&(await Promise.allSettled(g.map(async L=>{let u=await q.registerTool(L,B?{signal:B}:void 0);if(N.registered.push(L.name),!B)return;let v=()=>{try{typeof u?.unregister=="function"?u.unregister():q.unregisterTool?.(L.name)}catch{}};B.aborted?v():B.addEventListener("abort",v,{once:!0})}))).forEach((L,u)=>{if(L.status==="fulfilled"||L.reason?.name==="AbortError")return;let b=g[u].name,K=xe(L.reason);N.failed.push({name:b,reason:K}),console.warn(`@ashiato/webmcp: could not register tool "${b}": ${K}`)}),N)}return Object.freeze({wrapTool:Y,finishTool:_,register:$,resume:Z,get tools(){return o.slice()}})}function C(n){return Object(n)===n&&!Array.isArray(n)}function j(n){return String(n)===n}function Ke(n){return Number.isInteger(n)}function It(n){return Number.isFinite(n)}function z(n,e){let t=n;for(let r of e.split("."))t=C(t)?t[r]:void 0;return t}function Be(n){return Array.isArray(n)&&n.every(e=>C(e)&&j(e.id)&&j(e.merchandiseId)&&Ke(e.quantity)&&j(e.title))}var O=n=>j(n)&&n?n:It(n)?String(n):void 0,Dt=n=>Ke(n)&&n>=0?n:void 0;function ke(n){if(Array.isArray(n))return n;if(C(n)){if(Array.isArray(n.nodes))return n.nodes;if(Array.isArray(n.edges))return n.edges.map(e=>C(e)?e.node:void 0)}}function We(n){let e=C(n)&&C(n.cart)?n.cart:n;if(!C(e))return null;let t=ke(e.lines)??ke(e.line_items)??ke(e.items);if(!t)return null;let r=[];for(let i of t){if(!C(i))return null;let o=C(i.merchandise)?i.merchandise:C(i.item)?i.item:{},s=C(o.product)?o.product:{},d=O(i.id)??O(i.key),c=O(o.id)??O(i.merchandiseId)??O(i.variant_id),a=Dt(i.quantity);if(!d||!c||a===void 0)return null;let l=O(s.title)??O(o.title)??O(i.title)??O(i.product_title)??"an item";r.push({id:d,merchandiseId:c,quantity:a,title:l})}return r}function Ve(n){if(!C(n))return null;let e=C(n.cart)?n.cart:n,t=ke(e.line_items)??ke(e.lines);if(!t)return null;let r=[];for(let i of t){if(!C(i))return null;let o=C(i.item)?i.item:C(i.merchandise)?i.merchandise:{},s=O(o.id)??O(i.merchandiseId)??O(i.variant_id)??O(i.id),d=Dt(i.quantity)??1;if(!s)return null;r.push({merchandiseId:s,quantity:d})}return r}function I(n){let e=new Map;for(let t of n)t.quantity>0&&e.set(t.merchandiseId,(e.get(t.merchandiseId)??0)+t.quantity);return e}function De(n,e){let t=I(n),r=I(e);if(t.size!==r.size)return!1;for(let[i,o]of t)if(r.get(i)!==o)return!1;return!0}function W(n,e,t=()=>{}){return e.find(r=>r.merchandiseId===n)?.title??t(n)??`item ${n.split("/").pop()}`}function _t(n,e){let t=I(n);return[...I(e)].flatMap(([r,i])=>(t.get(r)??0)<i?[r]:[])}function qt(n,e,t){let r=I(n);return[...I(e).keys()].filter(i=>!r.has(i)&&!t.has(i))}function Pt(n){let e=[],t=/- (.+?) \(id: gid:\/\/shopify\/Product\/\d+, handle: [^,)]+, variant_id: (gid:\/\/shopify\/ProductVariant\/\d+)\)/g;for(let i of n.matchAll(t))e.push([i[2],i[1]]);let r=/^(.+?) has \d+ variants?\./m.exec(n)?.[1];if(r)for(let i of n.matchAll(/- (.+?) \(id: (gid:\/\/shopify\/ProductVariant\/\d+)\)/g))e.push([i[2],i[1]==="Default Title"?r:`${r} \u2013 ${i[1]}`]);return e}function Nt(n){return n.length<2?n[0]??"":`${n.slice(0,-1).join(", ")} and ${n.at(-1)}`}var Je=(n,e)=>e>1?`${e} ${n}`:n;function Ye(n,e,t){let r=I(n),i=I(e),o={added:[],removed:[],changed:[]};for(let[s,d]of i){let c=r.get(s);c===void 0?o.added.push([t(s),d]):c!==d&&o.changed.push([t(s),c,d])}for(let[s]of r)i.has(s)||o.removed.push(t(s));return o}function jt(n,e,t=()=>{}){let r=Ye(n,e,s=>W(s,n,t)),i=[r.added.length,r.removed.length,r.changed.length].filter(Boolean).length,o=r.added.length+r.removed.length+r.changed.length;if(!o)return"No change to your cart";if(i>1)return`Changed ${o} items in your cart`;if(r.changed.length){let[s,d,c]=r.changed[0];return o===1?`Changed ${s} from ${d} to ${c}`:`Changed ${o} items in your cart`}return r.removed.length?o===1?`Removed ${r.removed[0]}`:o===2?`Removed ${Nt(r.removed)}`:`Removed ${r.removed[0]} and ${o-1} more`:o===1?`Added ${Je(...r.added[0])}`:o===2?`Added ${Nt(r.added.map(s=>Je(...s)))}`:`Added ${r.added[0][0]} and ${o-1} more`}function Ge(n){let e=n.filter(t=>t.quantity>0);return e.length?e.map(t=>Je(t.title,t.quantity)).join(", "):"Your cart was empty"}function zt(n,e,t=()=>{}){let r=I(n),i=I(e),o=[...new Set([...r.keys(),...i.keys()])].filter(a=>r.get(a)!==i.get(a));if(!o.length)return null;if(o.length===1)return{};let s=o.every(a=>!r.get(a)),d=o.every(a=>!i.get(a));return o.length===2&&(s||d)?{}:{afterText:o.map(a=>{let l=(i.get(a)??0)-(r.get(a)??0);return`${l>0?"+":"\u2212"}${Math.abs(l)} ${W(a,n,t)}`}).join(", ")}}function Ft(n,e){let{before:t}=n;if(!t||!e)return`Undid: ${n.summary}.`;let r=Ye(t,e,o=>W(o,[...e,...t])),i=r.added.length+r.removed.length+r.changed.length;return i===1&&r.added.length?`Took ${r.added[0][0]} out of your cart.`:i===1&&r.removed.length?`${r.removed[0]} is back in your cart.`:`Undid: ${n.summary[0].toLowerCase()}${n.summary.slice(1)}.`}function Ut(n,e){let{before:t}=n;if(!t||!e)return`Kept: ${n.summary}.`;let r=Ye(t,e,o=>W(o,[...e,...t])),i=[...r.added.map(([o])=>o),...r.removed,...r.changed.map(([o])=>o)];return i.length===1?`Kept ${i[0]}.`:`Kept: ${n.summary}.`}function Xe(n,e){let t=I(e),r=new Set,i=[];for(let o of n){let s=r.has(o.merchandiseId)?0:t.get(o.merchandiseId)??0;r.add(o.merchandiseId),s!==o.quantity&&i.push({id:o.id,quantity:s})}for(let[o,s]of t)r.has(o)||i.push({merchandiseId:o,quantity:s});return i}function Kt(n){let e=[];for(let i of n.matchAll(/^- (.+?) \(id: gid:\/\/shopify\/Product\/\d+, handle: [^,)]+\)/gm))e.push({title:i[1],looked:!1});let t=/^(.+?) has \d+ variants?\./m.exec(n)?.[1],r=[...n.matchAll(/^- .+\(id: gid:\/\/shopify\/ProductVariant\/\d+\).*$/gm)].map(i=>i[0]);return t&&r.length&&r.every(i=>i.endsWith(" - unavailable"))&&e.push({title:t,looked:!0}),e}function Bt(n){return n.replace(/\([^)]*\)/g," ").toLowerCase().split(/[^\p{L}\p{N}]+/u).flatMap(e=>e?[e.length>3&&e.endsWith("s")?e.slice(0,-1):e]:[])}function Qe(n,e){let t=new Set(Bt(n)),r=Bt(e);return r.length>0&&r.every(i=>t.has(i))}function Jt(n,e,t,r=()=>{}){let i=I(n);return[...I(e).keys()].filter(o=>!i.has(o)&&!t.some(s=>Qe(s,W(o,n,r))))}var it=()=>globalThis.Shopify?.actions,V=document.modelContext?.__ashiato??navigator.modelContext?.__ashiato,Un=new Map([["search_catalog","Searched the store"],["get_cart","Read the cart"],["ask_business","Asked about the store"],["get_ucp_profile","Read the store's agent profile"]]),Kn=new Map([["browse_store",n=>Wt(n,"navigate")&&Ze(n,"collection")?"Opened a collection page":"Browsed the store"],["get_product",n=>Wt(n,"catalog.navigate")?"Opened a product page":"Looked at a product"],["show_variant",n=>{if(!Ze(n,"catalog.variant_id")&&!Ze(n,"catalog.selected_options"))throw new Error("Provide either catalog.variant_id or catalog.selected_options.");return"Opened a product option's page"}],["proceed_to_checkout",()=>{if(Q&&!Q.some(n=>n.quantity>0))throw new Error("Cart is empty. Add items before checking out.");return"Opened checkout"}],["manage_orders",()=>"Opened the order history page"]]),Wt=(n,e)=>z(n,e)===!0,Ze=(n,e)=>{let t=z(n,e);return t!=null&&t!==""},Jn=new Set(["create_cart","update_cart","cancel_cart"]),Vt={id:"cart",label:"Cart"},T=new te({stepTimeoutMs:15e3}),Wn=2e4,Pe=Ot(T,{actor:{kind:"agent",name:"Your assistant",via:"webmcp"},intent:"",idleMs:Wn}),ot=0;function et(n){return{...n,async execute(...e){at(),ot++;try{return await n.execute(...e)}finally{ot--}}}}function Yt(){ot===0&&T.batch?.running&&T.endBatch()}var Q=null,ie=new Map,st="ashiato:shopify:run",Vn=30*6e4,Te=new Map,_e;function Yn(){try{let n=JSON.parse(sessionStorage.getItem(st)??"null");return n&&Date.now()-n.at<Vn&&Array.isArray(n.records)&&Array.isArray(n.afterCart)&&n.records.length?n:null}catch{return null}}function Gt(){let n=T.export({redact:e=>e});try{if(!n.length)return sessionStorage.removeItem(st);let e=n.flatMap(t=>ie.has(t.id)?[[t.id,ie.get(t.id)]]:[]);sessionStorage.setItem(st,JSON.stringify({at:Date.now(),records:n,afterCart:e,running:T.batch?.running===!0,names:[...fe],missed:F,queries:Ee,pins:[...Te]}))}catch{}}function at(){if(_e!==void 0)return;let n=Yn();if(!n||T.current().length||T.batch){_e=null;return}if(n.records.every(e=>ue.has(e.action)))try{T.import(n.records,{running:n.running===!0}),n.running&&Pe.resume();for(let[e,t]of n.afterCart)ie.set(e,t);for(let[e,t]of n.names??[])fe.has(e)||fe.set(e,t);for(let[e,t]of n.pins??[])Te.set(e,t);n.running&&(F=n.missed??[],Ee=n.queries??[]),document.querySelector("ashi-review")?.refresh?.(),je(),_e=n}catch(e){console.warn("[ashiato] Couldn't load the agent's changes from the last page.",e),_e=null}}var dt=new Map,ue=new Map,fe=new Map,le=n=>fe.get(n),X=null,F=[],Ee=[];function Xt(n,e,t){try{let r=n==="search_catalog"?z(e,"catalog.query")??z(e,"query"):void 0,i=j(r)?r:void 0;i&&Ee.push(i);for(let o of Kt(ct(t)))(o.looked||i&&Qe(i,o.title))&&!F.includes(o.title)&&F.push(o.title)}catch{}}function qe(n){return n.length<2?n[0]??"":`${n.slice(0,-1).join(", ")} and ${n.at(-1)}`}function ct(n){let e=lt(n);if(j(e))return e;let t=z(e,"content");return Array.isArray(t)?t.map(r=>rn(r)??"").join(`
`):""}function rn(n){let e=z(n,"text");return j(e)?e:void 0}function tt(n){try{for(let[e,t]of Pt(ct(n)))fe.set(e,t)}catch{}}function lt(n){if(!j(n))return n;try{return JSON.parse(n)}catch{return n}}async function D(){let n=dt.get("get_cart");if(n){let o=lt(await n.execute({},{})),s=We(z(o,"structuredContent"));if(s){Q=s;for(let d of s)fe.set(d.merchandiseId,d.title);return s}}let e=it();if(!e)throw new Error("Shopify's cart actions aren't ready on this page.");let t=await e.getCart(),r=z(t,"cart");if(r===null||z(r,"totalQuantity")===0)return Q=[],Q;let i=We(t);if(!i)throw new Error("Couldn't read the cart.");return Q=i,i}function Qt(n){if(C(n)){if(n.isError===!0){let e=n.content;return(Array.isArray(e)?e.map(r=>rn(r)??"").join(" "):"")||"The store refused the change."}if(Array.isArray(n.userErrors)&&n.userErrors.length)return"The store refused the change."}}function nt(n,e,t){let{record:r,...i}=t,o=dt.get(n);if(!o)throw new Error("This tool is no longer offered on this page.");return o.execute(e,i)}function Gn(n,e){if(!Q)throw new Error("The cart hasn't loaded yet. Try again in a moment.");let t=Q.map(c=>({...c})),r=n==="cancel_cart"?[]:Ve(e);if(!r)return{target:Vt,before:t,summary:"Changed your cart",beforeText:Ge(t)};let i=zt(t,r,le)??{beforeText:Ge(t)},o={target:Vt,before:t,summary:jt(t,r,le),...i},s=X?qt(t,r,X.asked):[],d=c=>c.map(a=>W(a,t,le)).join(", ");if(X&&s.length)o.flag={reason:`The store couldn't add ${d(X.missing)}. Your assistant added ${d(s)} instead.`},Te.set(o.flag.reason,`${d(s)} in place of ${d(X.missing)}`);else if(F.length){let c=Jt(t,r,Ee,le).map(l=>W(l,t,le)),a=F.length===1;c.length&&(o.flag={reason:`${qe(F)} ${a?"was":"were"} out of stock. Your assistant added ${qe(c)}.`},Te.set(o.flag.reason,`${qe(c)} in place of ${qe(F)}`))}return o}function Zt(n){dt.set(n.name,n);let e=ue.get(n.name);if(e)return e;let t={name:n.name,title:n.title,description:n.description,inputSchema:n.inputSchema,outputSchema:n.outputSchema,annotations:n.annotations};try{let r=Un.get(n.name);if(r!==void 0){let o=Pe.wrapTool({...t,async execute(d,c){let a=await nt(n.name,d,c);return tt(a),Xt(n.name,d,a),a}},{risk:"read",describe:()=>({target:{id:`shopify:${n.name}`,label:r},summary:r})}),s=et(o);return ue.set(n.name,s),s}let i=Kn.get(n.name);if(i){let{readOnlyHint:o,...s}=n.annotations??{},d=Pe.wrapTool({...t,annotations:s,async execute(a,l){let m=await nt(n.name,a,l);return tt(m),Xt(n.name,a,m),m}},{risk:"read",describe:a=>{let l=i(a);return{target:{id:`shopify:${n.name}`,label:l},summary:l}}}),c=et({...d,annotations:n.annotations??d.annotations});return ue.set(n.name,c),c}if(Jn.has(n.name)){let o=Pe.wrapTool({...t,async execute(d,c){let a=c.record.before;if(!Be(a))throw new Error("This call could not be described.");if(!De(await D(),a))throw new Error("The cart changed just now. Read it again and retry.");let l=await nt(n.name,d,c),m=Qt(lt(l));if(m)throw new Error(m);let h=await D(),p=n.name==="cancel_cart"?[]:Ve(d),y=p?_t(h,p):[];if(y.length){let A=y.map(S=>W(S,h,le)).join(", "),H=Xe(h,a),R=it();H.length&&R&&await R.updateCart({lines:H}).catch(()=>{});let M=await D();if(De(M,a))throw X={missing:y,asked:new Set(p?.map(S=>S.merchandiseId))},new Error(`The store didn't add ${A} (out of stock, or not in that quantity), so the cart was put back as it was. Call again without ${y.length===1?"it":"them"}, or with a substitute.`);return ie.set(c.record.id,M),{content:[{type:"text",text:`${ct(l)}
Not added: ${A}.`}]}}return ie.set(c.record.id,h),c.record.flag&&(X=null,F=[]),l}},{risk:"reversible",describe:d=>Gn(n.name,d),async canRevert(d){let c=ie.get(d.id);return c?De(await D(),c)||"The cart changed since. Undo the later change first.":"This change can't be undone here."},async revert(d){if(!Be(d.before))throw new Error("This change can't be undone here.");let c=Xe(await D(),d.before),a=it();if(c.length&&a){let l=Qt(await a.updateCart({lines:c}));if(l)throw new Error(l)}await D()}}),s=et(o);return ue.set(n.name,s),s}}catch(r){console.warn(`[ashiato] Couldn't wrap ${n.name}; passing it through.`,r)}return V?.passed.push(n.name),{...n,async execute(...r){let i=await n.execute(...r);return tt(i),i}}}function Xn(n){return"promise"in n&&n.promise instanceof Promise}function Qn(n){console.warn("[ashiato]",n)}var on=(n,e,t)=>`${n} ${n===1?e:t}`,en=n=>Be(n.before)?n.before:void 0;function Zn(n,e){let t=n.applied?`${e.actor.name} made ${on(n.applied,"change","changes")} to your cart.`:`${e.actor.name} made no changes.`;return n.flagged?`${t} ${n.flagged} ${n.flagged===1?"needs":"need"} a look.`:t}function er(n,e,t){let r=ie.get(e.id);return t.kind==="revert-all"?t.failed?`Undid ${on(t.records.length,"change","changes")}.`:"Your cart is back to how it was.":n==="revert"?Ft({summary:e.summary,before:en(e)},r):n==="keep"?Ut({summary:e.summary,before:en(e)},r):re(n,e,t)}function tr(n){return(n.flag&&Te.get(n.flag.reason))??n.summary}function nr(n,e){return e.running?`${e.actor.name} is changing your cart`:n.applied?`${e.actor.name} changed your cart`:ve.title(n,e)}var sn="ashiato:shopify:fold",rt=/(^|\/)cart\/?$/.test(location.pathname);function tn(){try{let n=localStorage.getItem(sn);return n==="open"||n==="folded"?n:null}catch{return null}}function rr(){let n=new CSSStyleSheet;n.replaceSync(`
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
  `),document.adoptedStyleSheets=[...document.adoptedStyleSheets,n],ir()}function ir(){let n=document.documentElement,e=null,t=new ResizeObserver(()=>{let i=e?.isConnected?Math.round(e.getBoundingClientRect().height):0;i?n.style.setProperty("--ashiato-shopify-below",`${i}px`):n.style.removeProperty("--ashiato-shopify-below")}),r=()=>{let i=document.getElementById("PBarNextFrameWrapper");i!==e&&(e&&t.unobserve(e),e=i,e?t.observe(e):n.style.removeProperty("--ashiato-shopify-below"))};r(),new MutationObserver(r).observe(document.body,{childList:!0})}function je(){let n=document.querySelector("aside.ashiato-shopify");n&&(n.hidden=!T.batch&&T.current().length===0)}function nn(){let n=document.body;if(n.querySelector("ashi-announcer")||n.append(document.createElement("ashi-announcer")),!n.querySelector("ashi-review")){let e=document.createElement("aside");e.className="ashiato-shopify",e.setAttribute("aria-label","Your assistant's changes");let t=document.createElement("ashi-review");t.setAttribute("collapsible",""),(rt||tn()!=="open")&&t.setAttribute("folded",""),e.dataset.page=rt?"cart":"other",e.append(t),rr(),T.addEventListener("batchstart",je),T.addEventListener("change",je),t.addEventListener("ashi-review-fold",r=>{let{folded:i}=r.detail;try{localStorage.setItem(sn,i?"folded":"open")}catch{}}),T.addEventListener("batchend",()=>{let r=T.summary();!rt&&tn()===null&&(r.flagged||r.pending||r.failed)&&t.removeAttribute("folded")}),e.addEventListener("click",()=>setTimeout(Yt,0)),n.append(e),je()}Ue(T,{announce:{batch:Zn,human:er},review:{title:nr,pinned:tr}}),T.addEventListener("human",Yt),T.addEventListener("change",Gt),T.addEventListener("batchend",Gt),T.addEventListener("batchend",()=>{X=null,F=[],Ee=[]}),document.addEventListener("shopify:cart:lines-update",e=>{Xn(e)&&e.promise.then(D,D).catch(()=>{})}),D().catch(()=>{window.addEventListener("load",()=>{D().catch(Qn)},{once:!0})})}if(V&&!V.failed){V.wrap=n=>{let e=Zt(n);return at(),e};for(let n of V.queue.splice(0))try{n.resolve(V.orig(Zt(n.tool),n.options))}catch(e){n.reject(e instanceof Error?e:new Error(String(e)))}at()}else console.warn("[ashiato] No WebMCP hook on this page: agent changes won't be recorded.");document.readyState==="loading"?document.addEventListener("DOMContentLoaded",nn,{once:!0}):nn();globalThis.ashiato=Object.freeze({seen:()=>[...V?.seen??[]],passed:()=>[...V?.passed??[]],late:()=>[...V?.late??[]],wrapped:()=>[...ue.keys()],records:()=>T.export(),cart:async()=>{try{return await D()}catch(n){return`error: ${n instanceof Error?n.message:String(n)}`}}});})();

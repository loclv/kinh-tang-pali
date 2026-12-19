/**
 * Dependency-free reference client. Inject native storage, cryptography and lifecycle for non-browser runtimes.
 * All methods are best effort. Never use the shared ingestion key for admin authentication.
 *
 * Source: sdk/typescript/index.ts of the self-hosted RunLumi telemetry service (factory mode, preview).
 * Copied into this repository; keep the wire format and consent behaviour identical to the original.
 * Local changes, all additive, each covered by tests/unit/telemetry-client.test.ts:
 *  1. `Crypto` is replaced by the small `CryptoLike` interface so React Native can inject an adapter (Hermes has no
 *     WebCrypto AES-GCM). Browsers still pass `globalThis.crypto`.
 *  2. `sealEnvelope` and the base64url helpers are exported so the envelope can be checked against the service's
 *     cross-language vector (tests/helpers/telemetry-vector.json) on every runtime. base64 no longer spreads a large
 *     array into one function call.
 *  3. `clock` option, so tests and adapters share one time source. Defaults to Date.now.
 *  4. Session control for multi-page sites: `foreground(resume)` continues a session without a new session_start,
 *     `detach()` ends the local session without an event, `currentSession()` reads it, `track(..., override)` can
 *     close an expired session with its own id and time, and `isEnabled()` reads the consent state.
 *  5. Scheduling timers are unref'd where the runtime supports it, so a test or script can exit.
 *  6. A pure JS UTF-8 fallback when the runtime has no TextEncoder, so importing the module can never throw.
 *  7. Opting out deletes the queue and install id first, each key on its own, and only then writes the opt-out marker,
 *     so a full store that cannot take the marker still loses the identity (and the deletion frees room for it).
 */
export interface Storage {
	get(key:string): string|null;
	set(key:string,value:string): void;
	remove(key:string):void;
}
/** The subset of Web Crypto the client uses. A native adapter only has to provide these four members. */
export interface CryptoLike {
	randomUUID(): string;
	getRandomValues<T extends Uint8Array>(array:T): T;
	subtle: {
		importKey(format:"raw",keyData:Uint8Array,algorithm:"AES-GCM",extractable:boolean,usages:string[]): Promise<unknown>;
		encrypt(algorithm:{name:"AES-GCM";iv:Uint8Array;additionalData:Uint8Array;tagLength:128},key:unknown,data:Uint8Array): Promise<ArrayBuffer>;
	};
}
export type Property=string|number|boolean;
type Metadata={version?:string;os?:string;device?:string;locale?:string;build?:string;sdk_version?:string;arch?:string;screen?:string;performance_tier?:string;distribution?:string};
type Event={id:string;install_id:string;session_id:string;name:string;occurred_at:number;props?:Record<string,Property>;metadata?:Metadata};
export interface Options extends Metadata {
	endpoint:string;key:string;kid?:string;app:string;platform:"ios"|"android"|"macos"|"windows"|"linux"|"web"|"other";
	environment?:"production"|"development"|"staging";version?:string;os?:string;device?:string;locale?:string;
	storage:Storage;crypto?:CryptoLike;fetch?:typeof fetch;enabled?:boolean;clock?:()=>number;
}
export interface SessionState {session:string;startedAt:number;activeDay:string}
const DAY=86400000, LIMIT=500, MAX_QUEUE=256*1024;
export const base64Url=(a:Uint8Array)=>{let s="";for(let i=0;i<a.length;i+=8192)s+=String.fromCharCode(...a.subarray(i,i+8192));return btoa(s).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");};
export const fromBase64Url=(s:string)=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(s.length/4)*4,"=")),c=>c.charCodeAt(0));
export const utf8=(text:string)=>{const out:number[]=[];for(const ch of text){let c=ch.codePointAt(0)!;if(c>=0xd800&&c<=0xdfff)c=0xfffd;if(c<0x80)out.push(c);else if(c<0x800)out.push(0xc0|c>>6,0x80|c&63);else if(c<0x10000)out.push(0xe0|c>>12,0x80|(c>>6&63),0x80|c&63);else out.push(0xf0|c>>18,0x80|(c>>12&63),0x80|(c>>6&63),0x80|c&63);}return Uint8Array.from(out);};
// A runtime without TextEncoder must not make importing this module throw: telemetry may never break the app.
const encode:{encode(text:string):Uint8Array}=typeof TextEncoder==="function"?new TextEncoder():{encode:utf8};
/** AES-256-GCM envelope. AAD is bound to the key id and path; a nonce must never be reused with another payload. */
export async function sealEnvelope(crypt:CryptoLike,key:string,kid:string,nonce:Uint8Array,plaintext:Uint8Array){
	const raw=fromBase64Url(key);
	if(raw.length!==32)throw new Error("invalid key");
	const imported=await crypt.subtle.importKey("raw",raw,"AES-GCM",false,["encrypt"]);
	const encrypted=await crypt.subtle.encrypt({name:"AES-GCM",iv:nonce,additionalData:encode.encode("telemetry:v1:"+kid+":POST:/v1/ingest"),tagLength:128},imported,plaintext);
	return {v:1 as const,kid,nonce:base64Url(nonce),ciphertext:base64Url(new Uint8Array(encrypted))};
}
export class Telemetry {
	private queue:Event[]=[];
	private readonly prefix:string;
	private readonly crypt:CryptoLike;
	private readonly send:typeof fetch;
	private readonly now:()=>number;
	private enabled:boolean;
	private install="";
	private session="";
	private activeDay="";
	private inFlight:Promise<void>|undefined;
	private retryAt=0;
	private failures=0;
	private active=false;
	private startedAt=0;
	private losses=0;
	private consentGeneration=0;
	private controller:AbortController|undefined;
	private timer:ReturnType<typeof setTimeout>|undefined;
	constructor(private readonly options:Options){
		this.prefix="telemetry:v1:"+options.app+":"+(options.environment||"production")+":";
		this.crypt=options.crypto||(globalThis as unknown as {crypto:CryptoLike}).crypto;
		this.send=options.fetch||globalThis.fetch.bind(globalThis);
		this.now=options.clock||Date.now;
		this.enabled=options.enabled===true; // explicit consent/policy decision
		try{
			if(options.storage.get(this.prefix+"disabled")==="1")this.enabled=false;
			if(!this.enabled){options.storage.remove(this.prefix+"queue");options.storage.remove(this.prefix+"install");}
			if(this.enabled){
				const saved=JSON.parse(options.storage.get(this.prefix+"queue")||"[]");
				if(Array.isArray(saved))this.queue=saved.filter(x=>x&&typeof x.id==="string"&&typeof x.occurred_at==="number").slice(-LIMIT);
				this.install=options.storage.get(this.prefix+"install")||"";
				if(!this.install){this.install=this.crypt.randomUUID();options.storage.set(this.prefix+"install",this.install);this.track("first_open");}
				this.persist();
			}
		}catch{this.enabled=false;}
	}
	private persist(){
		const cutoff=this.now()-7*DAY;
		const before=this.queue.length;
		this.queue=this.queue.filter(e=>e.occurred_at>=cutoff).slice(-LIMIT);
		while(this.queue.length&&encode.encode(JSON.stringify(this.queue)).length>MAX_QUEUE)this.queue.shift();
		this.losses+=before-this.queue.length;
		this.options.storage.set(this.prefix+"queue",JSON.stringify(this.queue));
	}
	private day(){return new Date(this.now()).toISOString().slice(0,10);}
	/** Consent state as the client sees it. */
	isEnabled():boolean{return this.enabled;}
	/** Call on foreground, including when a native app resumes. Pass `resume` to continue a session started by an earlier page. */
	foreground(resume?:SessionState){
		if(!this.enabled||this.active)return;
		try{
			this.active=true;
			if(resume){
				this.startedAt=resume.startedAt;this.session=resume.session;this.activeDay=resume.activeDay;
				void this.flush();
				return;
			}
			this.startedAt=this.now();
			this.session=this.crypt.randomUUID();this.activeDay=this.day();
			this.track("session_start");void this.flush();
		}catch{}
	}
	/** The running session, for adapters that persist it across page loads. */
	currentSession():SessionState|null{
		return this.active&&this.session?{session:this.session,startedAt:this.startedAt,activeDay:this.activeDay}:null;
	}
	/** Ends the local session without emitting session_end (the adapter has already closed it, or will close it later). */
	detach(){this.active=false;this.session="";}
	/** Call on foreground timer/activity if the app stays open across UTC midnight. */
	heartbeat(){
		if(!this.enabled||!this.active)return;
		const today=this.day();
		if(today!==this.activeDay){this.activeDay=today;this.track("active_day");}
	}
	background(){
		if(!this.enabled||!this.active)return;
		this.active=false;
		this.track("session_end",{duration_seconds:Math.max(0,Math.round((this.now()-this.startedAt)/1000))});this.session="";void this.flush();
	}
	/** `override` is for closing an earlier session after the fact; it never widens the property allowlist. */
	track(name:string,props?:Record<string,Property>,override?:{sessionId?:string;occurredAt?:number}){
		if(!this.enabled||!this.install||!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(name))return;
		try{
			const safe:Record<string,Property>={};
			for(const [k,v] of Object.entries(props||{})){
				if(Object.keys(safe).length>=8)break;
				if(!["feature","level","duration_seconds","duration_ms","error_code","currency","amount_minor","amount_micros","precision","source","placement","achievement","result","reason","step","transaction_id","dropped_count"].includes(k))continue;
				if(k==="transaction_id"){if((name==="purchase_completed"||name==="ad_impression")&&typeof v==="string"&&/^[A-Za-z0-9._:-]{1,200}$/.test(v))safe[k]=v;continue;}
				if(typeof v==="boolean"||(typeof v==="number"&&Number.isFinite(v)&&Math.abs(v)<=1e12)||(typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(v)))safe[k]=v;
			}
			const o=this.options;
			const metadata={version:o.version,os:o.os,device:o.device,locale:o.locale,build:o.build,sdk_version:o.sdk_version||"1.0.0-preview",arch:o.arch,screen:o.screen,performance_tier:o.performance_tier,distribution:o.distribution};
			this.queue.push({id:this.crypt.randomUUID(),install_id:this.install,session_id:override?.sessionId??this.session,name,occurred_at:override?.occurredAt??this.now(),props:safe,metadata});this.persist();
			this.schedule(3000);
		}catch{}
	}
	private schedule(ms:number){
		if(!this.enabled||this.timer)return;
		this.timer=setTimeout(()=>{this.timer=undefined;void this.flush();},Math.max(ms,this.retryAt-this.now()));
		(this.timer as unknown as {unref?:()=>void}).unref?.();
	}
	/** Explicit user choice persists across restarts. Disabling drops unsent events and rotates identity on re-enable. */
	setEnabled(value:boolean){
		if(!value){this.consentGeneration++;this.controller?.abort();this.retryAt=0;this.failures=0;}
		this.enabled=value;
		try{
			if(!value){
				if(this.timer)clearTimeout(this.timer);this.timer=undefined;
				this.queue=[];this.install="";this.session="";this.active=false;this.losses=0;
				for(const name of ["queue","install"]){try{this.options.storage.remove(this.prefix+name);}catch{}}
				this.options.storage.set(this.prefix+"disabled","1");
			}else{
				this.options.storage.remove(this.prefix+"disabled");
				if(!this.install){this.install=this.crypt.randomUUID();this.options.storage.set(this.prefix+"install",this.install);}
			}
		}catch{this.enabled=false;}
	}
	/** Expose only through an explicit user privacy action; never log or send to support automatically. */
	installationIdForPrivacy():string|null{return this.install||null;}
	flush():Promise<void>{
		if(!this.enabled||!this.queue.length)return Promise.resolve();
		if(this.inFlight)return this.inFlight;
		if(this.now()<this.retryAt){this.schedule(this.retryAt-this.now());return Promise.resolve();}
		const generation=this.consentGeneration;
		this.inFlight=this.flushOnce(generation).catch(()=>{
			if(!this.enabled||generation!==this.consentGeneration)return;
			this.failures++;this.retryAt=this.now()+Math.min(3600000,1000*2**Math.min(this.failures,12))+Math.random()*1000;
		}).finally(()=>{this.inFlight=undefined;if(this.enabled&&this.queue.length)this.schedule(1000);});
		return this.inFlight;
	}
	private async flushOnce(generation:number){
		const o=this.options;
		if(!o.endpoint.startsWith("https://"))throw new Error("HTTPS required");
		this.persist();
		if(this.losses>0&&this.active){const count=this.losses;this.losses=0;this.track("telemetry_queue_loss",{dropped_count:count});}
		const batch=this.queue.slice(0,25);
		if(!batch.length)return;
		const kid=o.kid||"v1";
		const nonce=this.crypt.getRandomValues(new Uint8Array(12));
		const clear=()=>encode.encode(JSON.stringify({app:o.app,environment:o.environment||"production",platform:o.platform,version:o.version,os:o.os,device:o.device,locale:o.locale,events:batch}));
		while(batch.length>1&&clear().length>16384)batch.pop();
		if(clear().length>16384){this.queue.shift();this.losses++;this.persist();return;}
		const sealed=await sealEnvelope(this.crypt,o.key,kid,nonce,clear());
		if(!this.enabled||generation!==this.consentGeneration)return;
		const controller=new AbortController();
		this.controller=controller;
		const timeout=setTimeout(()=>controller.abort(),10000);
		let r:Response;
		try{
			r=await this.send(o.endpoint.replace(/\/$/,"")+"/v1/ingest",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(sealed),signal:controller.signal,credentials:"omit"});
		}finally{clearTimeout(timeout);if(this.controller===controller)this.controller=undefined;}
		if(!this.enabled||generation!==this.consentGeneration)return;
		if(r.status===202||[400,413,415].includes(r.status)){
			if(r.status!==202)this.losses+=batch.length;
			else try{const ack=await r.json() as {rejected?:number};if(typeof ack.rejected==="number"&&ack.rejected>0)this.losses+=Math.min(batch.length,ack.rejected);}catch{}
			if(!this.enabled||generation!==this.consentGeneration)return;
			const ids=new Set(batch.map(e=>e.id));this.queue=this.queue.filter(e=>!ids.has(e.id));this.failures=0;this.retryAt=0;this.persist();return;
		}
		if(r.status===429){
			const seconds=Number(r.headers.get("retry-after"));
			this.retryAt=this.now()+(Number.isFinite(seconds)&&seconds>0?Math.min(seconds,86400):60)*1000;return;
		}
		throw new Error("temporary ingest failure");
	}
}

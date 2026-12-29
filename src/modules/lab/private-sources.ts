import { LabError } from './jobs.js';

type View={available:boolean;optedIn:boolean;links:[]};
type Consent={session:string;expires:number};
const sessionId=/^[a-f0-9]{48}$/;
const ttl=60*60_000,maxConsents=4096;
const validUser=(user:number)=>Number.isSafeInteger(user)&&user>0;

/**
 * Private local-library category is available unless explicitly disabled
 * by the operator (invalid values fail closed), and remains disabled for each user until
 * explicit adult/legal-use confirmation. No external URLs, lookup or streams.
 * The caller MUST verify signed Telegram initData and current main session.
 */
export class PrivateSources {
 readonly available:boolean;
 private consent=new Map<number,Consent>();
 constructor(env:Record<string,string|undefined>=process.env,private now=Date.now){
  const setting=env.VM_LISTEN_PRIVATE_ENABLED;
  this.available=setting===undefined||setting==='1';
 }
 private allowed(user:number,session:string){
  return this.available&&validUser(user)&&sessionId.test(session);
 }
 private prune(){
  const now=this.now();
  for(const [user,entry] of this.consent)if(entry.expires<=now)this.consent.delete(user);
 }
 status(user:number,session:string):View{
  if(!this.allowed(user,session))return {available:false,optedIn:false,links:[]};
  this.prune();
  const entry=this.consent.get(user);
  // Only a currently authenticated active session may call status().
  if(entry&&entry.session!==session)this.consent.delete(user);
  return {available:true,optedIn:entry?.session===session,links:[]};
 }
 optIn(user:number,session:string,confirmation:unknown):View{
  if(!this.allowed(user,session))throw new LabError('Private category is unavailable.');
  if(confirmation!==true)throw new LabError('Explicit adult and legal-use confirmation is required.');
  this.prune();
  if(!this.consent.has(user)&&this.consent.size>=maxConsents)throw new LabError('Too many active private sessions.');
  this.consent.set(user,{session,expires:this.now()+ttl});return this.status(user,session);
 }
 optOut(user:number,session:string):View{
  if(this.allowed(user,session)&&this.consent.get(user)?.session===session)this.consent.delete(user);
  return this.status(user,session);
 }
 invalidate(user:number,session?:string){
  const entry=this.consent.get(user);
  if(entry&&(session===undefined||entry.session===session))this.consent.delete(user);
 }
 /** A media request carrying the user's signed session proof may only use an
  * unexpired consent whose main player session is still active. */
 consented(user:number,active:(user:number,session:string)=>boolean):boolean{
  if(!this.available||!validUser(user))return false;
  const entry=this.consent.get(user);
  if(!entry)return false;
   if(entry.expires<=this.now()||!active(user,entry.session)){
    this.consent.delete(user);return false;
   }
   if(entry.expires-this.now()<ttl)entry.expires=this.now()+ttl;
   return true;
 }
}

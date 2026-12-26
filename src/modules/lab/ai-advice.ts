import type { Match } from './mashup.js';

/** Optional metadata-only explanation. Disabled unless the operator explicitly enables it. */
export async function optionalMatchAdvice(match: Match, signal: AbortSignal, env = process.env, request = fetch) {
  if (env.VM_MASHUP_AI_ADVICE !== '1' || !env.AI_BASE_URL || !env.AI_MODEL || !match.warnings.length) return;
  try {
    const base = new URL(env.AI_BASE_URL);
    if (base.username || base.password || base.search || base.hash ||
      base.protocol !== 'https:' && !(base.protocol === 'http:' && ['127.0.0.1','localhost','[::1]'].includes(base.hostname))) return;
    base.pathname = base.pathname.replace(/\/+$/, '') + '/chat/completions';
    const response = await request(base, {
      method:'POST', redirect:'error', signal:AbortSignal.any([signal,AbortSignal.timeout(8000)]),
      headers:{ 'content-type':'application/json', ...(env.AI_API_KEY ? { authorization:'Bearer '+env.AI_API_KEY } : {}) },
      body:JSON.stringify({model:env.AI_MODEL,messages:[
        {role:'system',content:'Explain the supplied heuristic music mixing metrics in at most one short sentence. Do not invent measurements.'},
        {role:'user',content:JSON.stringify(match)}],max_tokens:80,temperature:0.2}),
    });
    if (!response.ok || !response.body) return;
    const reader = response.body.getReader(); let out = '', bytes = 0;
    const decoder = new TextDecoder();
    try {
      while (true) {
        const {done,value} = await reader.read(); if(done)break;
        bytes+=value.length;if(bytes>32768)return;
        out+=decoder.decode(value,{stream:true});
      }
      out+=decoder.decode();
    }finally{ await reader.cancel().catch(()=>{}); }
    const data = JSON.parse(out) as {choices?: {message?:{content?: unknown}}[]};
    const content = data.choices?.[0]?.message?.content;
    if (typeof content === 'string') return content.replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,240);
  }catch{ /* advice is optional and must not prevent a local render */ }
}

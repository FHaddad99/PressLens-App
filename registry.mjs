// Browser-side adapter for private application data. Serve via HTTP, not file://.
export async function loadPrimary(base, match, framework, fetcher=fetch) {
  if (!['mechanical','danger'].includes(framework)) throw Error('Unknown framework');
  const get=async path=>{const r=await fetcher(new URL(path,base));if(!r.ok)throw Error(`Data request failed: ${path}`);return r;};
  const index=await (await get('index.json')).json();
  if(index.schema!=='presslens.primary.v1') throw Error('Unsupported schema');
  const meta=index.matches[String(match)];if(!meta)throw Error('Unknown development match');
  const registry={},primary={},coverage={};
  for(const [channel,entry] of Object.entries(meta.channels)){
    const info=entry[framework];coverage[channel]=info.status;
    if(['withheld_hash_mismatch','unavailable'].includes(info.status)){registry[channel]={};continue;}
    if(info.status!=='available')throw Error('Unknown coverage state');
    const bytes=await (await get(info.file)).arrayBuffer();
    const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
    if(digest!==info.sha256)throw Error(`Registry hash mismatch: ${channel}`);
    const decompressed=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const rows=JSON.parse(await new Response(decompressed).text());
    if(Object.keys(rows).length!==info.frames)throw Error('Registry count mismatch');
    for(const [key,row] of Object.entries(rows)){if(row.channel!==channel || (info.role!=='comparator' && key in primary)) throw Error('Invalid channel allocation: '+key);if(info.role!=='comparator')primary[key]=channel;}
    registry[channel]=rows;
  }
  return {match,framework,registry,primary,coverage,provenance:Object.fromEntries(Object.entries(meta.channels).map(([c,e])=>[c,e[framework].provenance])),complete:meta.complete[framework],lookup(period,frame){const key=`${period}|${frame}`;return registry[primary[key]]?.[key]??null;}};
}

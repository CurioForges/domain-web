// HTTP/SSE JSON preserves integer values supplied exactly by the native binding.
export const wireJson=value=>JSON.stringify(value,(_,v)=>typeof v==='bigint'?JSON.rawJSON(v.toString()):v);

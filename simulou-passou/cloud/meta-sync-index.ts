import {createMetaSyncWorker} from './meta-sync.mjs';
const handler=createMetaSyncWorker({
  supabaseUrl:Deno.env.get('SUPABASE_URL'),
  serviceKey:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
  publishableKey:Deno.env.get('SUPABASE_ANON_KEY'),
  metaToken:Deno.env.get('SP_META_STATS_TOKEN'),
  graphVersion:Deno.env.get('SP_META_GRAPH_VERSION')||'v27.0',
});
Deno.serve(handler);

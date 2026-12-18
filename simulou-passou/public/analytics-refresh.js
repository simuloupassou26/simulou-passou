export function createAnalyticsRefresh({context,fetchReport,applyReport,failed}){
  let busy=false;
  return async function refresh(){
    if(busy)return;
    const before=context();if(!before)return;
    busy=true;
    const same=()=>{const current=context();return current&&current.key===before.key&&current.root===before.root;};
    try{const report=await fetchReport(before.days);if(same())applyReport(report,before);}
    catch{if(same())failed(before);}
    finally{busy=false;}
  };
}

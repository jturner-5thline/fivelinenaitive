export const REPORT_DEAL_IDS = ['active-pipeline','closed-won','total-fees','avg-deal-size','closed-value-12m','closed-value-pop','ytd-cumulative','qtd-value','fees-pop','pipeline-by-stage','pipeline-by-type','pipeline-gauge','pipeline-treemap','stage-breakdown','conversion-funnel','deal-activity-12m','activity-heatmap','manager-performance','performance-radar','kpi-bullet','revenue-waterfall','revenue-forecast'];
export function reportDealValue(id: string,rows: {status?:unknown;stage?:unknown;value?:unknown;total_fee?:unknown}[]) {
 const active=rows.filter(d=>d.status!=='archived'),won=rows.filter(d=>d.status==='archived'&&d.stage==='closed-won'),lost=rows.filter(d=>d.status==='archived'&&d.stage==='closed-lost');
 const pipeline=active.reduce((s,d)=>s+Number(d.value||0),0),volume=won.reduce((s,d)=>s+Number(d.value||0),0),fees=won.reduce((s,d)=>s+Number(d.total_fee||0),0),rate=won.length+lost.length?won.length/(won.length+lost.length)*100:0;
 if(['closed-won','closed-value-12m','closed-value-pop','ytd-cumulative','qtd-value'].includes(id))return volume;
 if(['total-fees','fees-pop','revenue-waterfall'].includes(id))return fees;
 if(id==='avg-deal-size')return won.length?volume/won.length:0;
 if(id==='conversion-funnel')return rate;
 if(['deal-activity-12m','activity-heatmap'].includes(id))return rows.length;
 if(['manager-performance','performance-radar','kpi-bullet'].includes(id))return won.length;
 if(id==='revenue-forecast')return pipeline*rate/100;
 return pipeline;
}

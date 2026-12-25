import React from 'react';
import { CheckCircle } from 'lucide-react';

export default function EstimateSelectedStatusActions({selectedEstimate, btnGr, btnG, setEstimateStatusRemote, showLeadership = false, canActivate}) {
  const allowStatus = canActivate == null ? showLeadership : canActivate;
  return (
    <>
      {allowStatus && selectedEstimate.status!=='Активная'&&(
        <button onClick={()=>setEstimateStatusRemote(selectedEstimate,'Активная')} style={btnGr}>
          <CheckCircle size={14}/>Согласовать
        </button>
      )}
      {allowStatus && selectedEstimate.status==='Активная'&&(
        <button onClick={()=>setEstimateStatusRemote(selectedEstimate,'Черновик')} style={btnG}>
          Снять согласование
        </button>
      )}
      {allowStatus && selectedEstimate.status==='Архив'&&(
        <button onClick={()=>setEstimateStatusRemote(selectedEstimate,'Черновик')} style={btnG}>
          ↩ Черновик
        </button>
      )}
    </>
  );
}

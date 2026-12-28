import {buildReceiptOrder, receiptOrderAvailability} from '../../utils/print/receiptOrder';

export default function ReceiptOrderAction({invoice, companyContext, reconstructed, showPreview,
  disabled = false, buttonStyle, mutedColor}) {
  if (!showPreview) return null;
  const {visible, reason} = receiptOrderAvailability(invoice, companyContext, {reconstructed});
  if (!visible) return null;
  return (
    <div style={{display:'inline-flex', flexDirection:'column', gap:3, maxWidth:'100%', minWidth:0}}>
      <button type="button" aria-label="Приходный ордер М-4" disabled={disabled || Boolean(reason)}
        title={reason || 'Печать приходного ордера М-4'}
        onClick={() => showPreview(buildReceiptOrder(invoice, companyContext), 'Приходный ордер М-4')}
        style={{...buttonStyle, opacity:reason ? 0.6 : undefined, whiteSpace:'normal'}}>
        Приходный ордер М-4
      </button>
      {reason && <span style={{color:mutedColor, fontSize:11, maxWidth:220, overflowWrap:'anywhere'}}>{reason}</span>}
    </div>
  );
}

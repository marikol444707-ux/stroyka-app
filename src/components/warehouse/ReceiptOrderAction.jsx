import {buildReceiptOrder, receiptOrderAvailability, receiptOrderNeedsProfile} from '../../utils/print/receiptOrder';

export default function ReceiptOrderAction({invoice, companyContext, reconstructed, showPreview,
  disabled = false, buttonStyle, mutedColor}) {
  if (!showPreview) return null;
  const {visible, reason} = receiptOrderAvailability(invoice, companyContext, {reconstructed});
  if (!visible) return null;
  const title = 'Приходный ордер М-4';
  return (
    <div style={{display:'inline-flex', flexDirection:'column', gap:3, maxWidth:'100%', minWidth:0}}>
      <button type="button" aria-label="Приходный ордер М-4" disabled={disabled || Boolean(reason)}
        title={reason || 'Печать приходного ордера М-4'}
        onClick={() => showPreview(buildReceiptOrder(invoice, companyContext), title)}
        style={{...buttonStyle, opacity:reason ? 0.6 : undefined, whiteSpace:'normal'}}>
        Приходный ордер М-4
      </button>
      {!reason && receiptOrderNeedsProfile(invoice) && <button type="button" disabled={disabled}
        onClick={() => showPreview(profile => buildReceiptOrder(invoice, companyContext, profile),
          title + ' · черновик', invoice)} style={{...buttonStyle, whiteSpace:'normal'}}>
        Черновик М-4 с реквизитами
      </button>}
      {reason && <span style={{color:mutedColor, fontSize:11, maxWidth:220, overflowWrap:'anywhere'}}>{reason}</span>}
    </div>
  );
}

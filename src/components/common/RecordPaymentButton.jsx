import React from 'react';
import SubmitButton from './SubmitButton';

// Keep each row locked during both dialogs without implying a write has started.
export default function RecordPaymentButton({onRecord, ...props}) {
  const [step, setStep] = React.useState('');
  const record = async () => {
    try {
      return await onRecord(setStep);
    } finally {
      setStep('');
    }
  };
  return <SubmitButton {...props} onClick={record} pendingLabel={step || 'Ждём подтверждения…'}/>;
}

import useAsyncSubmit from '../../hooks/useAsyncSubmit';

export default function SubmitButton({onClick, children, disabled, pendingLabel='Сохраняем…', ...props}) {
  const {submit, pending, error} = useAsyncSubmit(onClick);
  return <>
    <button type="button" {...props} onClick={submit} aria-busy={pending} disabled={disabled || pending}>
      {pending ? pendingLabel : children}
    </button>
    {error && <span role="alert">{error}</span>}
  </>;
}

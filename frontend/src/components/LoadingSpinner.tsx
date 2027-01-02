export default function LoadingSpinner({ text }: { text?: string }) {
  return (
    <div className="d-flex justify-content-center align-items-center p-5">
      <div className="spinner-border text-primary me-3" role="status" aria-hidden="true" />
      {text && <span>{text}</span>}
    </div>
  );
}

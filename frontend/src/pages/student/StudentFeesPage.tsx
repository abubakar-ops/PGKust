import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { isAxiosError } from "axios";
import { getCurrentSession } from "../../api/courses";
import { getFeeStatus, initOnlinePayment, payManual } from "../../api/fees";
import LoadingSpinner from "../../components/LoadingSpinner";
import Alert from "../../components/Alert";
import { useAuth } from "../../context/AuthContext";
import type { FeePayment } from "../../types";

type FeeStatus = FeePayment | { academic_year: string; status: string };

const paymentsEnabled = import.meta.env.VITE_FEES_API_READY === "true";
const STATUS_BADGE: Record<string, string> = {
  APPROVED: "bg-success",
  PENDING: "bg-warning text-dark",
  REJECTED: "bg-danger",
  NOT_PAID: "bg-secondary",
};

function isPayment(fee: FeeStatus | undefined): fee is FeePayment {
  return !!fee && "id" in fee;
}

function failureMessage(error: unknown, fallback: string) {
  if (isAxiosError<{ detail?: string }>(error) && typeof error.response?.data?.detail === "string") {
    return error.response.data.detail;
  }
  return fallback;
}

export default function StudentFeesPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const returnedFromCheckout = searchParams.has("reference") || searchParams.has("trxref");
  const queryClient = useQueryClient();
  const feeQueryKey = ["student-fee-status", user?.id];
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [receipt, setReceipt] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [startingCheckout, setStartingCheckout] = useState(false);
  const receiptRef = useRef<HTMLInputElement>(null);

  const sessionQuery = useQuery({
    queryKey: ["current-session"],
    queryFn: async () => (await getCurrentSession()).data,
    retry: false,
  });
  const feeQuery = useQuery({
    queryKey: feeQueryKey,
    queryFn: async () => (await getFeeStatus()).data,
    retry: false,
    refetchInterval: (query) => {
      const fee = query.state.data;
      if (fee?.status === "APPROVED" || fee?.status === "REJECTED") return false;
      return returnedFromCheckout || (isPayment(fee) && fee.payment_method === "ONLINE" && fee.status === "PENDING")
        ? 10000
        : false;
    },
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSuccess("");
    if (!paymentsEnabled) {
      setError("Payment submission is temporarily unavailable.");
      return;
    }
    if (!receipt) {
      setError("Please attach your payment receipt.");
      return;
    }
    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append("receipt", receipt);
      const { data } = await payManual(formData);
      queryClient.setQueryData(feeQueryKey, data);
      if (returnedFromCheckout) {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete("reference");
        nextParams.delete("trxref");
        setSearchParams(nextParams, { replace: true });
      }
      setSuccess("Payment submitted. It will be reviewed by the admin.");
      setReceipt(null);
      if (receiptRef.current) receiptRef.current.value = "";
    } catch (err: unknown) {
      setError(failureMessage(err, "Failed to submit payment. Please try again."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleOnlinePayment = async () => {
    setError("");
    setSuccess("");
    if (!paymentsEnabled) {
      setError("Payment submission is temporarily unavailable.");
      return;
    }
    setStartingCheckout(true);
    try {
      const { data } = await initOnlinePayment();
      const url = new URL(data.authorization_url);
      if (url.protocol !== "https:" || url.hostname !== "checkout.paystack.com") {
        throw new Error("Invalid Paystack checkout URL.");
      }
      window.location.assign(url.href);
    } catch (err: unknown) {
      setError(failureMessage(err, "Could not start online payment. Please try again."));
      setStartingCheckout(false);
    }
  };

  if (sessionQuery.isPending || feeQuery.isPending) return <LoadingSpinner />;

  const fee = feeQuery.data;
  const status = fee?.status;
  const year = sessionQuery.data?.name;
  const rejectionReason = isPayment(fee) ? fee.rejection_reason : "";
  const processing = status !== "APPROVED" && status !== "REJECTED" &&
    (returnedFromCheckout || (isPayment(fee) && fee.payment_method === "ONLINE" && status === "PENDING"));
  const sessionMismatch = !!sessionQuery.data && !!fee && sessionQuery.data.name !== fee.academic_year;
  const canSubmit = paymentsEnabled && !!sessionQuery.data && !sessionQuery.isError && !!fee && !feeQuery.isError && !sessionMismatch;

  return (
    <div className="container py-4" style={{ maxWidth: 720 }}>
      <div className="mb-3">
        <h4 className="fw-bold mb-0">Session Registration / Fees</h4>
        <p className="text-muted small mb-0">
          Pay your departmental fee for the current academic session to unlock enrollment-dependent
          features such as course materials.
        </p>
      </div>
      <Alert type="danger" message={error} />
      <Alert type="success" message={success} />
      {sessionQuery.isError && <div className="alert alert-danger" role="alert">Could not load the current session and fee. Please try again later.</div>}
      {feeQuery.isError && <div className="alert alert-danger" role="alert">Could not load your payment status. Please try again later.</div>}
      {sessionMismatch && <div className="alert alert-danger" role="alert">The payment status does not match the current session. Please reload the page.</div>}

      <div className="card border-0 shadow-sm mb-4">
        <div className="card-body">
          <div className="d-flex justify-content-between align-items-center flex-wrap gap-2">
            <div>
              <div className="text-muted small">Academic Session</div>
              <div className="fw-semibold">{year ?? "—"}</div>
              <div className="text-muted small mt-2">Department Fee</div>
              <div className="fw-semibold">{sessionQuery.data ? `₦${sessionQuery.data.department_fee}` : "Unavailable"}</div>
            </div>
            {status && <span className={`badge ${STATUS_BADGE[status] ?? "bg-secondary"}`}>{status}</span>}
          </div>
          {status === "REJECTED" && rejectionReason && (
            <div className="alert alert-danger mt-3 mb-0 py-2 small">Rejected: {rejectionReason}</div>
          )}
        </div>
      </div>

      {status === "APPROVED" ? (
        <div className="alert alert-success">
          Your fee for {year} has been approved. You can now access course materials and other
          session-locked features.
        </div>
      ) : processing ? (
        <div className="alert alert-warning" role="status">
          Your online payment is processing. Your status will update when payment is confirmed.
        </div>
      ) : status === "PENDING" ? (
        <div className="alert alert-warning">
          Your payment for {year} is pending admin review. You will be notified once it is approved.
        </div>
      ) : fee && (
        <div className="card border-0 shadow-sm">
          <div className="card-body">
            {!paymentsEnabled && <div className="alert alert-warning">Payment submission is temporarily unavailable.</div>}
            <h6 className="fw-bold mb-3">Pay Online</h6>
            <button type="button" className="btn btn-outline-primary mb-4" disabled={!canSubmit || submitting || startingCheckout} onClick={() => void handleOnlinePayment()}>
              {startingCheckout ? "Starting checkout…" : "Pay online"}
            </button>
            <h6 className="fw-bold mb-3">{status === "REJECTED" ? "Re-submit Manual Payment" : "Submit Manual Payment"}</h6>
            <form onSubmit={(e) => void handleSubmit(e)}>
              <div className="mb-3">
                <label className="form-label" htmlFor="fee-receipt">Payment Receipt</label>
                <input
                  id="fee-receipt"
                  ref={receiptRef}
                  type="file"
                  className="form-control"
                  accept=".pdf,.jpg,.jpeg,.png"
                  onChange={(e) => setReceipt(e.target.files?.[0] ?? null)}
                  disabled={!canSubmit || submitting || startingCheckout}
                  required
                />
                <div className="form-text">Upload a scanned copy or photo of your bank teller/receipt.</div>
              </div>
              <button type="submit" className="btn btn-primary" disabled={!canSubmit || submitting || startingCheckout}>
                {submitting ? "Submitting…" : "Submit Payment"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

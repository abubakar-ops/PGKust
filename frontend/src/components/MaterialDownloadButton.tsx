import { useState } from "react";
import { downloadMaterial } from "../api/courses";
import type { CourseMaterial } from "../types";

interface Props {
  material: CourseMaterial;
  className: string;
  label: string;
}

export default function MaterialDownloadButton({ material, className, label }: Props) {
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");

  async function handleDownload() {
    setDownloading(true);
    setError("");
    try {
      const { data, headers } = await downloadMaterial(material.id);
      const disposition = headers["content-disposition"];
      const encodedFilename = disposition?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
      const filename = encodedFilename
        ? decodeURIComponent(encodedFilename)
        : disposition?.match(/filename="?([^";]+)"?/i)?.[1]
          ?? material.file?.split("/").pop()
          ?? material.title;
      const url = URL.createObjectURL(data);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError("Could not download this material. Please try again.");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div>
      <button type="button" className={className} disabled={downloading} onClick={() => void handleDownload()}>
        {downloading ? "Downloading…" : label}
      </button>
      {error && <div className="text-danger small mt-1" role="alert">{error}</div>}
    </div>
  );
}

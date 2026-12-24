"use client";

import { useRouter } from "next/navigation";
import { PdfUpload } from "@/components/pdf-upload";

export function CourseUserGuide({
  courseId,
  hasFile,
  canWrite,
}: {
  courseId: string;
  hasFile: boolean;
  canWrite: boolean;
}) {
  const router = useRouter();
  return (
    <div className="border-line bg-surface-raised rounded-md border p-4">
      <PdfUpload
        label="User guide for HRDC emails"
        endpoint={`/api/courses/${courseId}/user-guide`}
        hasFile={hasFile}
        canWrite={canWrite}
        onSaved={() => router.refresh()}
      />
    </div>
  );
}

"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

// The image library, in the browser: an upload button, and (in a post) the
// images to pick from. Uploads go to /api/social/image.

export type PickerImage = { id: string; url: string; name: string };

const MAX_BYTES = 4 * 1024 * 1024;
const MAX_SIDE = 2160;

// Instagram takes JPEG only and the library 4 MB, so a PNG or a bigger photo
// is redrawn as a JPEG here, in the browser, before it is sent. A JPEG that
// already fits goes up untouched.
async function asJpeg(file: File): Promise<File> {
  if (file.type === "image/jpeg" && file.size <= MAX_BYTES) return file;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error(`${file.name} could not be read as an image.`);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const g = canvas.getContext("2d");
  if (!g) throw new Error("This browser could not prepare the image.");
  // See-through parts would turn black in a JPEG.
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((r) =>
    canvas.toBlob(r, "image/jpeg", 0.92),
  );
  if (!blob) throw new Error("This browser could not prepare the image.");
  return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", {
    type: "image/jpeg",
  });
}

export async function upload(file: File): Promise<PickerImage> {
  const body = new FormData();
  body.append("file", await asJpeg(file));
  const res = await fetch("/api/social/image", { method: "POST", body });
  const json = await res.json().catch(() => null);
  if (!res.ok)
    throw new Error(json?.error?.message ?? "The upload failed. Try again.");
  return json as PickerImage;
}

export function UploadButton({
  onUploaded,
  label = "Upload images",
}: {
  onUploaded?: (img: PickerImage) => void;
  label?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onChange(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setError(null);
    try {
      for (const f of Array.from(files)) {
        const img = await upload(f);
        onUploaded?.(img);
      }
      if (!onUploaded) router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The upload failed.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png"
        multiple
        className="sr-only"
        id="social-upload"
        onChange={(e) => onChange(e.target.files)}
      />
      <label
        htmlFor="social-upload"
        className="border-line bg-surface-muted inline-block cursor-pointer rounded-lg border px-4 py-2 text-sm font-medium"
      >
        {busy ? "Uploading…" : label}
      </label>
      <span className="text-ink-muted ml-2 text-xs">JPG or PNG</span>
      {error && (
        <p role="alert" className="text-danger mt-1 text-sm">
          {error}
        </p>
      )}
    </div>
  );
}

// Picks up to `max` images for a post, in the order they are ticked. The
// choice is sent with the post's form as `mediaIds`.
export function MediaPicker({
  library,
  selected,
  max,
  disabled = false,
}: {
  library: PickerImage[];
  selected: PickerImage[];
  max: number;
  disabled?: boolean;
}) {
  // The post's images first (one may have left the library since), then the
  // rest of the library.
  const [items, setItems] = useState<PickerImage[]>(() => {
    const seen = new Set(selected.map((s) => s.id));
    return [...selected, ...library.filter((l) => !seen.has(l.id))];
  });
  const [chosen, setChosen] = useState<string[]>(selected.map((s) => s.id));
  const [over, setOver] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);

  const shift = (i: number, d: -1 | 1) =>
    setChosen((c) => {
      const j = i + d;
      if (j < 0 || j >= c.length) return c;
      const next = [...c];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  // Drop image files anywhere on the box to upload and pick them.
  async function onDrop(files: FileList) {
    setDropError(null);
    try {
      for (const f of Array.from(files)) {
        if (!/^image\/(jpeg|png)$/.test(f.type)) {
          setDropError("Only JPG or PNG images can be dropped here.");
          continue;
        }
        const img = await upload(f);
        setItems((i) => [img, ...i]);
        setChosen((c) => (c.length >= max ? c : [...c, img.id]));
      }
    } catch (e) {
      setDropError(e instanceof Error ? e.message : "The upload failed.");
    }
  }

  const toggle = (id: string) =>
    setChosen((c) =>
      c.includes(id)
        ? c.filter((x) => x !== id)
        : c.length >= max
          ? c
          : [...c, id],
    );

  return (
    <div
      onDragOver={(e) => {
        if (disabled || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        if (disabled || !e.dataTransfer.files.length) return;
        e.preventDefault();
        setOver(false);
        void onDrop(e.dataTransfer.files);
      }}
      className={`rounded-xl border-2 border-dashed p-2 ${over ? "border-action bg-surface-muted" : "border-transparent"}`}
    >
      {chosen.map((id) => (
        <input key={id} type="hidden" name="mediaIds" value={id} />
      ))}
      {!disabled && (
        <UploadButton
          label="Upload new images"
          onUploaded={(img) => {
            setItems((i) => [img, ...i]);
            setChosen((c) => (c.length >= max ? c : [...c, img.id]));
          }}
        />
      )}
      <p className="text-ink-muted mt-1 text-xs">
        Or drag JPG or PNG files onto this box.
      </p>
      {dropError && (
        <p role="alert" className="text-danger mt-1 text-sm">
          {dropError}
        </p>
      )}
      {chosen.length > 1 && !disabled && (
        <ol
          className="mt-2 flex flex-wrap gap-2"
          aria-label="Order the images post in"
        >
          {chosen.map((id, i) => {
            const img = items.find((x) => x.id === id);
            return (
              <li
                key={id}
                className="border-line flex items-center gap-1 rounded-lg border p-1"
              >
                <button
                  type="button"
                  aria-label="Move earlier"
                  disabled={i === 0}
                  onClick={() => shift(i, -1)}
                  className="h-7 w-6 cursor-pointer disabled:opacity-30"
                >
                  ◀
                </button>
                {/* eslint-disable-next-line @next/next/no-img-element -- small order thumbnail */}
                <img
                  src={img?.url}
                  alt={`Image ${i + 1}`}
                  className="h-10 w-10 rounded object-cover"
                />
                <span className="text-xs font-medium">{i + 1}</span>
                <button
                  type="button"
                  aria-label="Move later"
                  disabled={i === chosen.length - 1}
                  onClick={() => shift(i, 1)}
                  className="h-7 w-6 cursor-pointer disabled:opacity-30"
                >
                  ▶
                </button>
              </li>
            );
          })}
        </ol>
      )}
      {items.length === 0 ? (
        <p className="text-ink-muted mt-2 text-sm">
          The library is empty. Upload an image to use it here.
        </p>
      ) : (
        <ul className="mt-2 grid max-h-80 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-5">
          {items.map((img) => {
            const n = chosen.indexOf(img.id);
            return (
              <li key={img.id}>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => toggle(img.id)}
                  aria-pressed={n >= 0}
                  title={img.name || "Image"}
                  className={`relative block aspect-square w-full overflow-hidden rounded-lg border-2 ${n >= 0 ? "border-action" : "border-line"} disabled:cursor-default`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- library images are already sized by the uploader */}
                  <img
                    src={img.url}
                    alt={img.name || "Library image"}
                    className="h-full w-full object-cover"
                  />
                  {n >= 0 && (
                    <span className="bg-action text-action-ink absolute top-1 left-1 rounded-full px-2 text-xs font-semibold">
                      {n + 1}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-ink-muted mt-1 text-xs">
        {chosen.length} of {max} picked. They post in the order you pick them.
      </p>
    </div>
  );
}

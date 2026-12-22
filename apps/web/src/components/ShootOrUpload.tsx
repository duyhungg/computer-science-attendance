"use client";

import { CameraIcon, ImageUpIcon } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/** A button that asks: take class photos with the camera, or upload photos already taken. */
export function ShootOrUpload({
  children,
  onCamera,
  onFiles,
  align = "end",
}: {
  /** The trigger button. */
  children: ReactNode;
  onCamera: () => void;
  onFiles: (files: File[]) => void;
  align?: "start" | "end";
}) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
        <DropdownMenuContent align={align} className="w-56">
          <DropdownMenuItem onSelect={onCamera}>
            <CameraIcon /> Chụp bằng camera
          </DropdownMenuItem>
          {/* The picker opens in this tap: browsers only allow it from a user gesture. */}
          <DropdownMenuItem onSelect={() => picker.current?.click()}>
            <ImageUpIcon /> Tải ảnh có sẵn lên
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <input
        ref={picker}
        type="file"
        accept="image/*,.heic,.heif"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}

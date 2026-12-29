import * as React from "react"

import { useI18n } from "@/i18n"
import { cn } from "@/lib/utils"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  if (type === "file") {
    return <FileInput className={className} {...props} />
  }

  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "border-input file:text-foreground placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground flex h-9 w-full min-w-0 rounded-md border bg-transparent px-3 py-1 text-base shadow-xs transition-[color,box-shadow] outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]",
        "aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
        className
      )}
      {...props}
    />
  )
}

// The native file control renders browser-language text, so a localized surface is drawn over it.
function FileInput({
  className,
  onChange,
  ...props
}: Omit<React.ComponentProps<"input">, "type">) {
  const { t } = useI18n()
  const [fileName, setFileName] = React.useState<string | null>(null)

  return (
    <div
      data-slot="input"
      className={cn(
        "border-input relative flex h-9 w-full min-w-0 items-center gap-3 rounded-md border bg-transparent px-1 text-sm shadow-xs transition-[color,box-shadow]",
        "focus-within:border-ring focus-within:ring-ring/50 focus-within:ring-[3px]",
        "has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 has-[[aria-invalid=true]]:border-destructive",
        className
      )}
    >
      <input
        type="file"
        className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        onChange={(event) => {
          const files = event.currentTarget.files

          setFileName(
            files && files.length > 0
              ? Array.from(files, (file) => file.name).join(", ")
              : null
          )
          onChange?.(event)
        }}
        {...props}
      />
      <span
        aria-hidden="true"
        className="pointer-events-none shrink-0 rounded-sm bg-muted px-2.5 py-1 text-xs font-medium text-foreground"
      >
        {t("common.choose_file")}
      </span>
      <span
        aria-hidden="true"
        className="pointer-events-none min-w-0 truncate text-muted-foreground"
      >
        {fileName ?? t("common.no_file_selected")}
      </span>
    </div>
  )
}

export { Input }

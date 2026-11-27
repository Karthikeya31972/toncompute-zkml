import type { ReactNode } from 'react'

export function PageHeading({
  title,
  description,
  children,
}: {
  title: string
  description: string
  children?: ReactNode
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-tight text-balance sm:text-2xl">
          {title}
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-pretty text-muted-foreground">
          {description}
        </p>
      </div>
      {children}
    </div>
  )
}

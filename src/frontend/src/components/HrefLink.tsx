import { useNavigate } from '@tanstack/react-router'
import type { AnchorHTMLAttributes, MouseEvent, Ref } from 'react'

interface Props extends AnchorHTMLAttributes<HTMLAnchorElement> {
  href: string
  ref?: Ref<HTMLAnchorElement>
}

const isPlainClick = (e: MouseEvent) =>
  e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey

// A link to a full in-app URL (path and query) that the router navigates to.
// Modified clicks keep the browser's own behaviour, such as opening a new tab.
export function HrefLink({ href, ref, onClick, ...props }: Props) {
  const navigate = useNavigate()

  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e)
    if (e.defaultPrevented || !isPlainClick(e)) return
    e.preventDefault()
    void navigate({ href })
  }

  return <a ref={ref} href={href} onClick={handleClick} {...props} />
}

import { useEffect, useRef, useState } from 'react'

// Open/closed state for a dropdown panel that closes on any mousedown outside
// the element `ref` is attached to.
export function usePopover() {
  const [isOpen, setIsOpen] = useState(false)
  const ref = useRef(null)

  useEffect(() => {
    if (!isOpen) return
    const closeOnOutsideClick = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setIsOpen(false)
    }
    document.addEventListener('mousedown', closeOnOutsideClick)
    return () => document.removeEventListener('mousedown', closeOnOutsideClick)
  }, [isOpen])

  return { ref, isOpen, toggle: () => setIsOpen((open) => !open) }
}

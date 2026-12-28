import { useEffect, useRef, useState } from 'react'

// Renders its children only once they come near the screen (400 px ahead), then keeps them. Until then: a shimmer
// placeholder with the SAME size (className gives the height), so nothing moves when the real content arrives.
// Used for the charts lower on a page: the page opens without building every chart at once (smoother on phones).
export default function NearScreen({ className = '', children }) {
  const box = useRef(null)
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    if (near || !box.current) return undefined
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { setNear(true); io.disconnect() }
    }, { rootMargin: '400px 0px' })
    io.observe(box.current)
    return () => io.disconnect()
  }, [near])
  return (
    <div ref={box} className={className} data-near-screen={near ? 'shown' : 'waiting'}>
      {near ? children : <div className="nx-a-skel h-full w-full rounded-xl" aria-hidden="true" />}
    </div>
  )
}

"use client"

import Image from "next/image"
import { useState } from "react"

/**
 * The demo film on /demo: the page's own cover until Play, then YouTube's no-cookie player. The cover keeps YouTube's
 * title and red button off the picture (they land on the logo and the headline), and nothing of YouTube's loads until a
 * person asks for it. A chapter link (`start`) means they already chose to play, so the player comes up at once.
 */
export function FilmPlayer({
  src,
  title,
  play,
  started,
}: {
  src: string
  title: string
  play: string
  started: boolean
}) {
  const [on, setOn] = useState(started)
  if (on)
    return (
      <iframe
        className="aspect-video w-full rounded-lg bg-ink"
        src={started ? src : `${src}&autoplay=1`}
        title={title}
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        // YouTube refuses an embed that arrives without a referrer (error 153): the frame sends the site's origin.
        referrerPolicy="strict-origin-when-cross-origin"
        allowFullScreen
      />
    )
  return (
    <button
      type="button"
      onClick={() => setOn(true)}
      aria-label={play}
      className="group relative aspect-video w-full cursor-pointer overflow-hidden rounded-lg bg-ink"
    >
      <Image
        src="/film-cover.jpg"
        alt=""
        fill
        priority
        sizes="(min-width: 1100px) 1000px, 100vw"
        className="object-cover transition-[filter] group-hover:brightness-110"
      />
    </button>
  )
}

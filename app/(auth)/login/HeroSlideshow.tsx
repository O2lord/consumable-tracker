"use client";

import { useEffect, useState } from "react";

/**
 * The pictures behind the sign-in hero, cross-fading from one to the next every `seconds`. The server sends the
 * list already shuffled, so each visit starts on a different picture. One picture just stays; none renders nothing.
 */
export function HeroSlideshow({ urls, seconds }: { urls: string[]; seconds: number }) {
  const [index, setIndex] = useState(0);
  const count = urls.length;

  useEffect(() => {
    if (count < 2) return;
    const timer = setInterval(() => setIndex((i) => (i + 1) % count), seconds * 1000);
    return () => clearInterval(timer);
  }, [count, seconds]);

  if (count === 0) return null;
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden="true">
      {urls.map((url, i) => (
        <div
          key={url}
          className={`absolute inset-0 bg-cover bg-center transition-opacity duration-1000 motion-reduce:transition-none ${
            i === index ? "opacity-100" : "opacity-0"
          }`}
          style={{ backgroundImage: `url("${url}")` }}
        />
      ))}
    </div>
  );
}

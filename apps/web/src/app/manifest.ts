import type { MetadataRoute } from "next";

/** Lets phones add CeCortex to the home screen with its own icon and a black launch screen. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "CeCortex",
    short_name: "CeCortex",
    description: "Cece, the voice assistant for your business.",
    start_url: "/app",
    display: "standalone",
    background_color: "#000000",
    theme_color: "#000000",
    icons: [
      { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/brand/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}

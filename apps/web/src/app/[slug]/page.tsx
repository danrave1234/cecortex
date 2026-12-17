import { notFound } from "next/navigation";
import { LaunchPage } from "../../components/public/Launch";
import { isLaunchSlug, launchSlugs, publicMetadata } from "../../lib/publicSite";

export function generateStaticParams() {
  return launchSlugs.map((slug) => ({ slug }));
}

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props) {
  const { slug } = await params;
  if (!isLaunchSlug(slug)) notFound();
  return publicMetadata(slug);
}

export default async function PublicPage({ params }: Props) {
  const { slug } = await params;
  if (!isLaunchSlug(slug)) notFound();
  return <LaunchPage slug={slug} />;
}

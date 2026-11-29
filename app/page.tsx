import { getHomepageStats } from "@/lib/homepage-stats";
import HomePageClient from "@/components/home-page-client";

// ISR: Revalidate homepage metrics every 1 hour (3600 seconds)
export const revalidate = 3600;

export default async function HomePage() {
  const stats = await getHomepageStats();
  return <HomePageClient initialStats={stats} />;
}

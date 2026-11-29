import { SiteHeader } from "@/components/SiteHeader";
import { DemoBanner, SiteFooter } from "@/components/common";
import { dataMode } from "@/lib/data/repository";

export default function SiteLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      <SiteHeader />
      <DemoBanner show={dataMode() === "demo"} />
      <main id="main" tabIndex={-1}>
        <div className="container">{children}</div>
      </main>
      <SiteFooter />
    </>
  );
}

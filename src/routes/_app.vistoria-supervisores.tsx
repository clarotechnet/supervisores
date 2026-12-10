import { createFileRoute } from "@tanstack/react-router";
import { VistoriaDashboard } from "@/components/vistoria/VistoriaDashboard";

export const Route = createFileRoute("/_app/vistoria-supervisores")({
  ssr: false,
  component: VistoriaDashboard,
});

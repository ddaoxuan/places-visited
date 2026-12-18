import { PlacesVisited } from "@/components/places-visited";
import { places } from "@/lib/places";

export default function Home() {
  return <PlacesVisited places={places} />;
}

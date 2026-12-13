/**
 * The three tours the simulation can run, and the cities they visit. The clubs are invented, the coordinates are
 * real and the driving times are estimates (world/src/geo.ts). No chain, no DOM.
 */
import { drive, type LatLng } from "@greenroom/world/geo";

export interface City extends LatLng { city: string; venue: string; country: string }

const CITIES: Record<string, [country: string, venue: string, lat: number, lng: number]> = {
  Aarhus: ["DK", "Smorrebrod Social", 56.156, 10.21],
  Albacete: ["ES", "Windmill Wattage", 38.994, -1.858],
  Amsterdam: ["NL", "The Floating Tulip", 52.373, 4.892],
  Barcelona: ["ES", "Tapas & Treble", 41.387, 2.17],
  Basel: ["CH", "Rhine Riot", 47.56, 7.589],
  Berlin: ["DE", "Neon Otter Club", 52.52, 13.405],
  Bilbao: ["ES", "Pintxo Pit", 43.263, -2.935],
  Bologna: ["IT", "Tortellini Tremolo", 44.494, 11.343],
  Bordeaux: ["FR", "Cork & Chorus", 44.838, -0.579],
  Bratislava: ["SK", "Danube Drop", 48.149, 17.107],
  Bremen: ["DE", "Four Animals Club", 53.079, 8.802],
  Brno: ["CZ", "Night Tram Nine", 49.195, 16.607],
  Brussels: ["BE", "Waffle & Woofer", 50.85, 4.352],
  Budapest: ["HU", "Goulash Groove", 47.498, 19.04],
  Burgos: ["ES", "Cathedral of Fuzz", 42.344, -3.697],
  Cologne: ["DE", "Feedback Cathedral", 50.938, 6.96],
  Copenhagen: ["DK", "Hygge Hardcore", 55.676, 12.568],
  Dijon: ["FR", "Mustard Seed Hall", 47.322, 5.041],
  Dresden: ["DE", "Elbe Echo", 51.05, 13.737],
  Florence: ["IT", "Renaissance Riffs", 43.77, 11.256],
  Geneva: ["CH", "Quiet Please", 46.204, 6.143],
  Genoa: ["IT", "Pesto Presto", 44.406, 8.946],
  Gothenburg: ["SE", "Herring & Hi-Hats", 57.709, 11.975],
  Graz: ["AT", "Pumpkin Seed Hall", 47.07, 15.439],
  Grenoble: ["FR", "Cable Car Club", 45.188, 5.724],
  Groningen: ["NL", "Bicycle Bell Club", 53.219, 6.567],
  Gyor: ["HU", "Four Rivers Room", 47.687, 17.635],
  Hamburg: ["DE", "Low Tide Lounge", 53.551, 9.994],
  Hanover: ["DE", "Static Goose", 52.376, 9.732],
  Innsbruck: ["AT", "Alpine Amp", 47.269, 11.404],
  Karlstad: ["SE", "Sun & Snare", 59.379, 13.504],
  Katowice: ["PL", "Black Coal Ballroom", 50.265, 19.024],
  Kiel: ["DE", "Gull Wing", 54.323, 10.123],
  Krakow: ["PL", "Pierogi Pit", 50.065, 19.945],
  Leipzig: ["DE", "The B-Side", 51.34, 12.374],
  Lille: ["FR", "Le Petit Larsen", 50.629, 3.057],
  Limoges: ["FR", "Porcelain Punk", 45.834, 1.261],
  Linz: ["AT", "Steel City Social", 48.306, 14.286],
  Ljubljana: ["SI", "Dragon Dock", 46.056, 14.506],
  Lodz: ["PL", "Loom Room", 51.759, 19.456],
  Luxembourg: ["LU", "The Tiny Duchy", 49.612, 6.13],
  Lyon: ["FR", "Bouchon Bass", 45.764, 4.836],
  Madrid: ["ES", "Siesta Cancelled", 40.417, -3.704],
  Malmö: ["SE", "Bridge & Chorus", 55.605, 13.004],
  Maribor: ["SI", "Old Vine Hall", 46.555, 15.646],
  Marseille: ["FR", "Salt & Static", 43.297, 5.381],
  Milan: ["IT", "Risotto Rumble", 45.464, 9.19],
  Montpellier: ["FR", "Garrigue Garage", 43.611, 3.877],
  Munich: ["DE", "The Loud Pretzel", 48.137, 11.576],
  Münster: ["DE", "Saddle Sore", 51.961, 7.626],
  Nantes: ["FR", "The Wooden Elephant", 47.218, -1.554],
  Nice: ["FR", "Pebble & Bass", 43.71, 7.262],
  Nuremberg: ["DE", "Gingerbread Grunge", 49.452, 11.077],
  Odense: ["DK", "Ugly Duckling Club", 55.403, 10.402],
  Örebro: ["SE", "Lake Effect", 59.275, 15.213],
  Oslo: ["NO", "Fjord Feedback", 59.914, 10.752],
  Ostrava: ["CZ", "Coal & Soul", 49.821, 18.262],
  Paris: ["FR", "La Baguette Electrique", 48.857, 2.352],
  Perpignan: ["FR", "Last Exit Pyrenees", 42.689, 2.895],
  Perugia: ["IT", "Chocolate Drop", 43.111, 12.389],
  Pisa: ["IT", "The Leaning Stage", 43.716, 10.402],
  Poznan: ["PL", "Two Goats Club", 52.406, 16.925],
  Prague: ["CZ", "The Loud Golem", 50.076, 14.438],
  Rennes: ["FR", "Crepe Escape", 48.117, -1.678],
  Rimini: ["IT", "Beach Umbrella", 44.06, 12.566],
  Rome: ["IT", "When in Reverb", 41.903, 12.496],
  Rotterdam: ["NL", "Container Nine", 51.924, 4.478],
  Salzburg: ["AT", "Wolfgang's Basement", 47.81, 13.055],
  Stockholm: ["SE", "Meatball Mosh", 59.329, 18.069],
  Strasbourg: ["FR", "Bretzel Noir", 48.573, 7.752],
  Stuttgart: ["DE", "Turbo Spaetzle", 48.776, 9.183],
  Torun: ["PL", "The Crooked Tower", 53.014, 18.598],
  Toulouse: ["FR", "Violet Volume", 43.605, 1.444],
  Tours: ["FR", "Loire Louder", 47.394, 0.685],
  Trieste: ["IT", "Espresso Noise", 45.65, 13.777],
  Turin: ["IT", "Gianduja Groove", 45.07, 7.687],
  Valencia: ["ES", "Paella Punk", 39.47, -0.377],
  Venice: ["IT", "The Leaky Gondola", 45.44, 12.316],
  Verona: ["IT", "Balcony Scene", 45.438, 10.992],
  Vienna: ["AT", "Schnitzel & Synths", 48.208, 16.373],
  Warsaw: ["PL", "The Midnight Milk Bar", 52.23, 21.012],
  Wroclaw: ["PL", "Gnome Dome", 51.108, 17.039],
  Zagreb: ["HR", "Blue Tram Basement", 45.815, 15.982],
  Zaragoza: ["ES", "North Wind Hall", 41.649, -0.889],
  Zurich: ["CH", "Fondue Underground", 47.377, 8.541],
};
const city = (name: string): City => {
  const [country, venue, lat, lng] = CITIES[name];
  return { city: name, country, venue, lat, lng };
};
export const ALL_CITIES: City[] = Object.keys(CITIES).map(city);

export type TourId = "eight" | "twenty" | "months";
export interface Tour {
  id: TourId;
  title: string;
  tagline: string;
  route: City[];
  /** Days after the first show, one per stop. */
  days: number[];
  /** Millionths of a USDC a ticket. The longer the tour, the cheaper, so it fits the budget. */
  price: number;
  /** What the viewer lends the band: millionths of a USDC, and lamports. Most of it comes back. */
  budget: { usdc: number; lamports: number };
  /** Fewest and most shows that miss their target, and how many sell out. */
  misses: [number, number];
  soldOut: number;
  /** Milliseconds the van takes to a show, at the doors, and after the payout. */
  pace: { drive: number; doors: number; rest: number };
  /** From real runs on devnet. */
  typical: { transactions: number; minutes: string };
}

const spread = (shows: number, days: number) => Array.from({ length: shows }, (_, i) => Math.round((i * days) / (shows - 1)));
const cities = (names: string) => names.split(", ").map(city);

export const TOURS: Tour[] = [
  {
    id: "eight", title: "8 dates", tagline: "A quick loop",
    route: cities("Berlin, Amsterdam, Brussels, Paris, Zurich, Milan, Vienna, Prague"),
    days: spread(8, 21), price: 10_000, budget: { usdc: 10_000_000, lamports: 300_000_000 }, misses: [2, 3], soldOut: 1,
    pace: { drive: 2_600, doors: 900, rest: 700 }, typical: { transactions: 85, minutes: "2" },
  },
  {
    id: "twenty", title: "20 dates", tagline: "Half the continent",
    route: cities("Hamburg, Amsterdam, Brussels, Paris, Nantes, Bordeaux, Toulouse, Barcelona, Marseille, Lyon, Zurich, Milan, Venice, Ljubljana, Vienna, Budapest, Krakow, Prague, Leipzig, Berlin"),
    days: spread(20, 32), price: 7_000, budget: { usdc: 17_500_000, lamports: 500_000_000 }, misses: [4, 4], soldOut: 3,
    pace: { drive: 1_500, doors: 450, rest: 300 }, typical: { transactions: 190, minutes: "3" },
  },
  {
    id: "months", title: "2 months", tagline: "The big one",
    route: cities("Stockholm, Oslo, Gothenburg, Copenhagen, Aarhus, Hamburg, Groningen, Amsterdam, Brussels, Paris, Nantes, Bordeaux, Bilbao, Madrid, Valencia, Barcelona, Marseille, Lyon, Geneva, Zurich, Milan, Florence, Rome, Bologna, Venice, Ljubljana, Zagreb, Budapest, Vienna, Krakow, Warsaw, Poznan, Wroclaw, Prague, Leipzig, Berlin"),
    days: spread(36, 60), price: 4_000, budget: { usdc: 18_000_000, lamports: 800_000_000 }, misses: [6, 6], soldOut: 5,
    pace: { drive: 1_150, doors: 350, rest: 200 }, typical: { transactions: 330, minutes: "4" },
  },
];
export const tourById = (id: TourId) => TOURS.find((tour) => tour.id === id) ?? TOURS[0];

export const tourKm = (route: LatLng[]) => route.slice(1).reduce((sum, stop, index) => sum + drive(route[index], stop).km, 0);
export const countriesOf = (route: City[]) => new Set(route.map(({ country }) => country)).size;

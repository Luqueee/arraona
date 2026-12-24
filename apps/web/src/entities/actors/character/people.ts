export interface Person {
  id: string;
  name: string;
  description: string;
  /** Portrait, 400 x 500. */
  image: string;
  age: number;
  height: number;
}

const DEFAULT = "nuria";
const portrait = (id: string) => `/models/character/${id}.webp`;

/** Everybody one can be. A person is listed here once the model is on disk. */
export const PEOPLE: readonly Person[] = [
  {
    id: DEFAULT,
    name: "Nuria",
    description: "Reparte paquetes por el centro.",
    image: portrait(DEFAULT),
    age: 30,
    height: 1.76,
  },
  {
    id: "priya",
    name: "Priya",
    description: "Siempre lleva un libro en la mochila.",
    image: portrait("priya"),
    age: 34,
    height: 1.62,
  },
  {
    id: "arjun",
    name: "Arjun",
    description: "Madruga hasta los domingos.",
    image: portrait("arjun"),
    age: 53,
    height: 1.71,
  },
  {
    id: "salma",
    name: "Salma",
    description: "Estudia por las tardes y nunca llega tarde.",
    image: portrait("salma"),
    age: 27,
    height: 1.67,
  },
  {
    id: "karim",
    name: "Karim",
    description: "Sale a correr junto al Ripoll cuando refresca.",
    image: portrait("karim"),
    age: 41,
    height: 1.8,
  },
  {
    id: "montse",
    name: "Montse",
    description: "Cuida las plantas de su balcón.",
    image: portrait("montse"),
    age: 64,
    height: 1.58,
  },
  { id: "pau", name: "Pau", description: "Se acaba de sacar el carné.", image: portrait("pau"), age: 21, height: 1.84 },
  {
    id: "mateo",
    name: "Mateo",
    description: "Arregla bicicletas en el patio de casa.",
    image: portrait("mateo"),
    age: 29,
    height: 1.75,
  },
  {
    id: "awa",
    name: "Awa",
    description: "Hace fotos de la ciudad cuando anochece.",
    image: portrait("awa"),
    age: 26,
    height: 1.74,
  },
  {
    id: "samuel",
    name: "Samuel",
    description: "El más alto de la cuadrilla; conduce sin prisa.",
    image: portrait("samuel"),
    age: 38,
    height: 1.9,
  },
];

/** File of a person's model; somebody unknown is the first of the list. */
export function modelOf(id: string): string {
  return id === DEFAULT || !PEOPLE.some((person) => person.id === id)
    ? "/models/character.glb"
    : `/models/character/${id}.glb`;
}

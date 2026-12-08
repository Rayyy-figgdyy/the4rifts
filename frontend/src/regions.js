// Region names match the `region` property in backend/data/processed/grid.geojson.
export const REGIONS = [
  { name: "Central Region", color: "#f0503a" },
  { name: "East Region", color: "#1e88d8" },
  { name: "North Region", color: "#12a37a" },
  { name: "North-East Region", color: "#8e44d6" },
  { name: "West Region", color: "#f2a20c" },
];

export const regionColor = (name) =>
  REGIONS.find((r) => r.name === name)?.color ?? "#999999";

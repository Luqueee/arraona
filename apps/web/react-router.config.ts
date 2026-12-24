import type { Config } from "@react-router/dev/config";

export default {
  ssr: false,
  appDirectory: "src",
  buildDirectory: process.env.ARRAONA_CAR_CAPTURE ? "build/car-capture" : "build",
} satisfies Config;

const normalize = (value: string) => value.replace(/[:-]/g, "").trim().toUpperCase();

export const WATER_LEVEL_DEVEUI = normalize(process.env.WATER_LEVEL_DEVEUI ?? "70B3D57BA0000A57");
export const WATER_METER_DEVEUI = normalize(process.env.WATER_METER_DEVEUI ?? "70B3D5B020038431");

export const DEVICES = {
  [WATER_LEVEL_DEVEUI]: { type: "water_level", decoder: "decentlab_mbx", name: "Decentlab DL-MBX" },
  [WATER_METER_DEVEUI]: { type: "water_meter", decoder: "cm3020", name: "NAS CM3020" }
} as const;

export const SENSOR_HEIGHT_M = Number(process.env.SENSOR_HEIGHT_M ?? 2.35);
export const MAX_WATER_LEVEL_M = Number(process.env.MAX_WATER_LEVEL_M ?? 1.8);
export const FLOW_COEFFICIENT = Number(process.env.FLOW_COEFFICIENT ?? 21 / 8);
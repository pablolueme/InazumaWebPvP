import type { Hissatsu, PlayerProfile } from '../core/duelEngine';

export interface SquadPlayerBlueprint {
  readonly profile: PlayerProfile;
  readonly homeX: number;
  readonly homeY: number;
  readonly spawnX: number;
  readonly spawnY: number;
}

// --- Supertécnicas reales de IE2 ---
export const HISSATSU_MANO_CELESTIAL: Hissatsu = {
  id: 'mano-celestial',
  name: 'Mano celestial',
  type: 'PARADA',
  element: 'MONTANA',
  basePower: 48,
  ptCost: 25,
};

export const HISSATSU_CABEZAZO_MEGATON: Hissatsu = {
  id: 'cabezazo-megaton',
  name: 'Cabezazo megatón',
  type: 'BLOQUEO',
  element: 'MONTANA',
  basePower: 42,
  ptCost: 22,
};

export const HISSATSU_EL_MURO: Hissatsu = {
  id: 'el-muro',
  name: 'El muro',
  type: 'BLOQUEO',
  element: 'MONTANA',
  basePower: 45,
  ptCost: 25,
};

export const HISSATSU_CARGA_DE_ROCA: Hissatsu = {
  id: 'carga-de-roca',
  name: 'Carga de roca',
  type: 'REGATE',
  element: 'MONTANA',
  basePower: 38,
  ptCost: 20,
};

export const HISSATSU_ENTRADA_HURACAN: Hissatsu = {
  id: 'entrada-huracan',
  name: 'Entrada huracán',
  type: 'REGATE',
  element: 'AIRE',
  basePower: 42,
  ptCost: 22,
};

export const HISSATSU_REMOLINO: Hissatsu = {
  id: 'remolino',
  name: 'Remolino',
  type: 'BLOQUEO',
  element: 'AIRE',
  basePower: 40,
  ptCost: 20,
};

export const HISSATSU_ESPEJISMO_DE_BALON: Hissatsu = {
  id: 'espejismo-de-balon',
  name: 'Espejismo de balón',
  type: 'REGATE',
  element: 'AIRE',
  basePower: 45,
  ptCost: 25,
};

export const HISSATSU_TORNADO_DE_FUEGO: Hissatsu = {
  id: 'tornado-de-fuego',
  name: 'Tornado de fuego',
  type: 'TIRO',
  element: 'FUEGO',
  basePower: 52,
  ptCost: 28,
};

export const HISSATSU_REGATE_ARDIENTE: Hissatsu = {
  id: 'regate-ardiente',
  name: 'Regate ardiente',
  type: 'REGATE',
  element: 'FUEGO',
  basePower: 43,
  ptCost: 23,
};

export const HISSATSU_ESCUDO_DE_FUERZA: Hissatsu = {
  id: 'escudo-de-fuerza',
  name: 'Escudo de fuerza',
  type: 'PARADA',
  element: 'FUEGO',
  basePower: 46,
  ptCost: 25,
};

export const HISSATSU_CICLON: Hissatsu = {
  id: 'ciclon',
  name: 'Ciclón',
  type: 'BLOQUEO',
  element: 'BOSQUE',
  basePower: 42,
  ptCost: 22,
};

export const HISSATSU_BARRIDO_DEFENSIVO: Hissatsu = {
  id: 'barrido-defensivo',
  name: 'Barrido defensivo',
  type: 'BLOQUEO',
  element: 'FUEGO',
  basePower: 43,
  ptCost: 24,
};

export const HISSATSU_CORTE_GIRATORIO: Hissatsu = {
  id: 'corte-giratorio',
  name: 'Corte giratorio',
  type: 'BLOQUEO',
  element: 'BOSQUE',
  basePower: 40,
  ptCost: 22,
};

export const HISSATSU_PINGUINO_EMPERADOR_2: Hissatsu = {
  id: 'pinguino-emperador-2',
  name: 'Pingüino emperador nº 2',
  type: 'TIRO',
  element: 'BOSQUE',
  basePower: 50,
  ptCost: 28,
};

/**
 * 5 jugadores azules (Raimon) en formación 1-2-1-1:
 * POR Mark, DEF Jack, DEF Nathan, MC Jude, DEL Axel.
 */
export function createBlueSquad(): SquadPlayerBlueprint[] {
  return [
    {
      homeX: 1100,
      homeY: 3015,
      spawnX: 1100,
      spawnY: 3015,
      profile: {
        id: 'blue-mark',
        name: 'Mark Evans',
        shortName: 'Mark',
        role: 'POR',
        element: 'MONTANA',
        stats: {
          level: 10,
          pe: 110,
          maxPe: 110,
          pt: 95,
          maxPt: 95,
          tiro: 54,
          fisico: 76,
          control: 68,
          defensa: 82,
          rapidez: 64,
          aguante: 80,
          valor: 86,
        },
        hissatsu: [HISSATSU_MANO_CELESTIAL, HISSATSU_CABEZAZO_MEGATON],
      },
    },
    {
      homeX: 680,
      homeY: 2260,
      spawnX: 700,
      spawnY: 2180,
      profile: {
        id: 'blue-jack',
        name: 'Jack Wallside',
        shortName: 'Jack',
        role: 'DEF',
        element: 'MONTANA',
        stats: {
          level: 10,
          pe: 100,
          maxPe: 100,
          pt: 80,
          maxPt: 80,
          tiro: 52,
          fisico: 68,
          control: 55,
          defensa: 66,
          rapidez: 54,
          aguante: 75,
          valor: 70,
        },
        hissatsu: [HISSATSU_EL_MURO, HISSATSU_CARGA_DE_ROCA],
      },
    },
    {
      homeX: 1520,
      homeY: 2260,
      spawnX: 1490,
      spawnY: 2180,
      profile: {
        id: 'blue-nathan',
        name: 'Nathan Swift',
        shortName: 'Nathan',
        role: 'DEF',
        element: 'AIRE',
        stats: {
          level: 10,
          pe: 102,
          maxPe: 102,
          pt: 88,
          maxPt: 88,
          tiro: 64,
          fisico: 71,
          control: 72,
          defensa: 70,
          rapidez: 86,
          aguante: 72,
          valor: 74,
        },
        hissatsu: [HISSATSU_ENTRADA_HURACAN, HISSATSU_REMOLINO],
      },
    },
    {
      homeX: 1100,
      homeY: 1740,
      spawnX: 1100,
      spawnY: 1710,
      profile: {
        id: 'blue-jude',
        name: 'Jude Sharp',
        shortName: 'Jude',
        role: 'MC',
        element: 'AIRE',
        stats: {
          level: 10,
          pe: 100,
          maxPe: 100,
          pt: 90,
          maxPt: 90,
          tiro: 74,
          fisico: 79,
          control: 79,
          defensa: 79,
          rapidez: 76,
          aguante: 70,
          valor: 75,
        },
        hissatsu: [HISSATSU_ESPEJISMO_DE_BALON],
      },
    },
    {
      homeX: 1360,
      homeY: 1360,
      spawnX: 1340,
      spawnY: 1480,
      profile: {
        id: 'blue-axel',
        name: 'Axel Blaze',
        shortName: 'Axel',
        role: 'DEL',
        element: 'FUEGO',
        stats: {
          level: 10,
          pe: 104,
          maxPe: 104,
          pt: 95,
          maxPt: 95,
          tiro: 88,
          fisico: 82,
          control: 78,
          defensa: 62,
          rapidez: 79,
          aguante: 74,
          valor: 82,
        },
        hissatsu: [HISSATSU_REGATE_ARDIENTE, HISSATSU_TORNADO_DE_FUEGO],
      },
    },
  ];
}

/**
 * 5 rivales rojos (Royal Academy) equivalentes en su mitad del campo (1-2-1-1):
 * POR King, DEF Drent, DEF Simmons, MC Waldon, DEL Samford.
 */
export function createRedSquad(): SquadPlayerBlueprint[] {
  return [
    {
      homeX: 1100,
      homeY: 185,
      spawnX: 1100,
      spawnY: 185,
      profile: {
        id: 'red-king',
        name: 'Joseph King',
        shortName: 'King',
        role: 'POR',
        element: 'FUEGO',
        stats: {
          level: 10,
          pe: 108,
          maxPe: 108,
          pt: 92,
          maxPt: 92,
          tiro: 52,
          fisico: 74,
          control: 66,
          defensa: 80,
          rapidez: 62,
          aguante: 78,
          valor: 80,
        },
        hissatsu: [HISSATSU_ESCUDO_DE_FUERZA, HISSATSU_BARRIDO_DEFENSIVO],
      },
    },
    {
      homeX: 720,
      homeY: 840,
      spawnX: 720,
      spawnY: 880,
      profile: {
        id: 'red-drent',
        name: 'Peter Drent',
        shortName: 'Drent',
        role: 'DEF',
        element: 'MONTANA',
        stats: {
          level: 10,
          pe: 100,
          maxPe: 100,
          pt: 80,
          maxPt: 80,
          tiro: 52,
          fisico: 68,
          control: 55,
          defensa: 66,
          rapidez: 54,
          aguante: 75,
          valor: 70,
        },
        hissatsu: [HISSATSU_EL_MURO],
      },
    },
    {
      homeX: 1480,
      homeY: 840,
      spawnX: 1480,
      spawnY: 880,
      profile: {
        id: 'red-simmons',
        name: 'Ben Simmons',
        shortName: 'Simmons',
        role: 'DEF',
        element: 'BOSQUE',
        stats: {
          level: 10,
          pe: 98,
          maxPe: 98,
          pt: 82,
          maxPt: 82,
          tiro: 56,
          fisico: 67,
          control: 64,
          defensa: 71,
          rapidez: 66,
          aguante: 70,
          valor: 68,
        },
        hissatsu: [HISSATSU_CICLON],
      },
    },
    {
      homeX: 1100,
      homeY: 1240,
      spawnX: 1100,
      spawnY: 1260,
      profile: {
        id: 'red-waldon',
        name: 'Herman Waldon',
        shortName: 'Waldon',
        role: 'MC',
        element: 'FUEGO',
        stats: {
          level: 10,
          pe: 100,
          maxPe: 100,
          pt: 86,
          maxPt: 86,
          tiro: 68,
          fisico: 73,
          control: 74,
          defensa: 69,
          rapidez: 71,
          aguante: 72,
          valor: 73,
        },
        hissatsu: [HISSATSU_BARRIDO_DEFENSIVO],
      },
    },
    {
      homeX: 880,
      homeY: 1440,
      spawnX: 900,
      spawnY: 1460,
      profile: {
        id: 'red-samford',
        name: 'David Samford',
        shortName: 'Samford',
        role: 'DEL',
        element: 'BOSQUE',
        stats: {
          level: 10,
          pe: 102,
          maxPe: 102,
          pt: 90,
          maxPt: 90,
          tiro: 84,
          fisico: 78,
          control: 77,
          defensa: 66,
          rapidez: 77,
          aguante: 71,
          valor: 78,
        },
        hissatsu: [HISSATSU_CORTE_GIRATORIO, HISSATSU_PINGUINO_EMPERADOR_2],
      },
    },
  ];
}

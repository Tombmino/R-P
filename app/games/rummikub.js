// Rummikub: a definition for the shared round-scoring engine.
//
// The app never deals or simulates tiles. Each round, tap "Went out /
// closed" on whoever emptied their rack first (they log 0 for that
// round); for everyone else, type in the points left on their rack —
// the value of each numbered tile, with a joker worth 30. Played to a
// fixed 4 rounds (house rule confirmed 30 Nov 2026); whoever has the
// LOWEST total across all 4 wins — there's no bonus for the player who
// went out beyond not taking a penalty that round.
//
// Deliberate exception to "six players max everywhere" (DECISIONS.md):
// a standard Rummikub set has 106 tiles, which comfortably supports at
// most 4 players — capped here, unlike the dice/card games where the
// deck or dice never run out.

import { mountRoundScoring } from '../core/round-scoring.js';

const strings = {
  es: {
    gameTitle: 'Rummikub',
    installPrompt: '📲 Instalar Ronda y Punto'
  },
  en: {
    gameTitle: 'Rummikub',
    installPrompt: '📲 Install Ronda y Punto'
  }
};

const rules = {
  es: {
    howItWorks: 'La app no reparte fichas ni sigue los turnos de la partida real: solo lleva la cuenta, ronda a ronda. En cuanto alguien vacía su atril, toca "Cerró / se bajó" en esa persona — no anota nada ese turno. A los demás les anotas los puntos de las fichas que les quedaron en el atril (comodín = 30). Se juegan 4 rondas; al terminar la cuarta, gana quien tenga MENOS puntos acumulados.',
    scoring: [
      { name: 'Cerró / se bajó', value: '0 pts esa ronda' },
      { name: 'Resto de jugadores', value: 'suma de las fichas que les quedan' },
      { name: 'Comodín en el atril', value: '30 pts' }
    ],
    houseRules: [
      'Para tu primera jugada necesitas sumar al menos 30 puntos en fichas propias; hasta entonces no puedes tocar los grupos ya puestos en la mesa.',
      'Una vez hay fichas en la mesa, cualquiera puede reorganizar los grupos existentes para colocar las suyas, siempre que todos los grupos sigan siendo válidos al terminar tu turno — esa es la gracia del juego.',
      'Hay dos comodines, que sustituyen a cualquier ficha.',
      'Si no puedes jugar, robas una ficha y tu turno termina.',
      'Se juegan 4 rondas (ajustado aquí); gana quien, sumando las 4, tenga menos puntos.'
    ],
    note: 'Las reglas de reparto, comodines y reorganización de grupos son del juego real — la app solo anota quién se bajó cada ronda y cuántos puntos se quedaron sin colocar los demás.'
  },
  en: {
    howItWorks: 'The app never deals tiles or follows the real turns — it only keeps score, round by round. The moment someone empties their rack, tap "Went out / closed" on that player — they log nothing that round. For everyone else, enter the points left on their rack (joker = 30). 4 rounds are played; after the fourth, whoever has the LOWEST total wins.',
    scoring: [
      { name: 'Went out / closed', value: '0 pts that round' },
      { name: 'Everyone else', value: 'sum of the tiles left on their rack' },
      { name: 'Joker left on the rack', value: '30 pts' }
    ],
    houseRules: [
      'Your first play needs to total at least 30 points on its own; until then you can\'t touch the groups already on the table.',
      'Once tiles are on the table, anyone can rearrange the existing groups to fit theirs in, as long as every group is still valid when their turn ends — that\'s the whole appeal of the game.',
      'There are two jokers, which stand in for any tile.',
      'If you can\'t play, you draw one tile and your turn ends.',
      '4 rounds are played (set here); whoever has the fewest points across all 4 wins.'
    ],
    note: 'Dealing, jokers and rearranging groups are all real-game mechanics — the app only logs who went out each round and how many points everyone else was left holding.'
  }
};

export const rummikubDef = {
  id: 'rummikub',
  storageKey: 'rummikub',
  titleKey: 'gameTitle',
  strings,
  rules,

  minSides: 2,
  maxSides: 4,
  sideKind: 'player',
  defaultSideCount: 2,
  playerColors: true,

  endCondition: { kind: 'fixedRounds', count: 4 },
  winnerBonus: 0,

  entry: {
    presets: [10, 20, 30, 40, 50],
    allowTyped: true,
    max: 400
  }
};

export function renderRummikub(container) {
  mountRoundScoring(container, rummikubDef);
}

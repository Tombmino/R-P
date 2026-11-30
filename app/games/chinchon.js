// Chinchón: a definition for the shared round-scoring engine.
//
// The app never deals cards or tracks hands. Each round, tap "Cerró /
// se bajó" on whoever closed the hand — they get a −25 bonus off their
// own total rather than a typed penalty (DECISIONS.md: closing = −25,
// the toggle between −10/−25/−50/auto-win is a decided-but-not-yet-
// exposed setting, same as every other game's house-rule toggles).
// Everyone else types their hand's deadwood value.
//
// A side reaching 100 points is eliminated but play continues for
// everyone else — last player standing wins (confirmed 30 Nov 2026;
// the simpler "game stops the instant anyone hits 100" variant was
// considered and not chosen).

import { mountRoundScoring } from '../core/round-scoring.js';

const CLOSING_BONUS = -25;
const THRESHOLD = 100;

const strings = {
  es: {
    gameTitle: 'Chinchón',
    installPrompt: '📲 Instalar Ronda y Punto'
  },
  en: {
    gameTitle: 'Chinchón',
    installPrompt: '📲 Install Ronda y Punto'
  }
};

const rules = {
  es: {
    howItWorks: 'La app no reparte cartas ni sigue la mano: solo lleva la cuenta, ronda a ronda. En cuanto alguien cierra (liga o se baja), toca "Cerró / se bajó" en esa persona — se le restan 25 puntos de su total. A los demás les anotas los puntos de las cartas que les quedaron en la mano (el escrutinio de la partida real decide ese número). Al llegar a 100 puntos, un jugador queda eliminado pero la partida sigue para el resto; gana quien quede en pie el último.',
    scoring: [
      { name: 'Cerró / se bajó', value: '−25 pts' },
      { name: 'Resto de jugadores', value: 'puntos de las cartas que les quedan en la mano' },
      { name: 'Eliminación', value: `a partir de ${THRESHOLD} pts` }
    ],
    houseRules: [
      `Cerrar resta ${Math.abs(CLOSING_BONUS)} puntos del total de quien cierra.`,
      `Al llegar o superar ${THRESHOLD} puntos, un jugador queda eliminado — pero la partida sigue para los demás.`,
      'Gana quien quede en pie el último (o, si varios llegan a 100 en la misma ronda, quien de ellos tenga menos puntos).',
      'Se puede jugar con baraja española o con una baraja francesa de 52 cartas quitando los 8, 9 y 10.'
    ],
    note: 'Cuántas cartas se reparten, cuándo se puede cerrar y cómo se cuenta el escrutinio son reglas del juego real — la app solo anota, cada ronda, quién cerró y cuántos puntos se quedó anotando cada uno de los demás.'
  },
  en: {
    howItWorks: 'The app never deals cards or follows the hand — it only keeps score, round by round. The moment someone closes the hand, tap "Went out / closed" on that player — 25 points come off their total. For everyone else, enter the points left in their hand (the real game\'s scrutiny decides that number). Reaching 100 points eliminates a player, but play continues for everyone else — last one standing wins.',
    scoring: [
      { name: 'Went out / closed', value: '−25 pts' },
      { name: 'Everyone else', value: 'points left in their hand' },
      { name: 'Elimination', value: `at ${THRESHOLD} pts or more` }
    ],
    houseRules: [
      `Closing subtracts ${Math.abs(CLOSING_BONUS)} points from whoever closed.`,
      `Reaching or passing ${THRESHOLD} points eliminates a player — but play continues for the rest.`,
      'The last player standing wins (or, if several hit 100 in the same round, whichever of them has the lowest total).',
      'Playable with a Spanish baraja or a 52-card deck with the 8s, 9s and 10s removed.'
    ],
    note: 'How many cards are dealt, when you\'re allowed to close, and how deadwood is counted are all real-game rules — the app only logs, each round, who closed and how many points everyone else was left holding.'
  }
};

export const chinchonDef = {
  id: 'chinchon',
  storageKey: 'chinchon',
  titleKey: 'gameTitle',
  strings,
  rules,

  minSides: 2,
  maxSides: 6,
  sideKind: 'player',
  defaultSideCount: 4,
  playerColors: true,

  endCondition: { kind: 'elimination', threshold: THRESHOLD },
  winnerBonus: CLOSING_BONUS,

  entry: {
    presets: [10, 20, 30, 40, 50],
    allowTyped: true,
    max: 150
  }
};

export function renderChinchon(container) {
  mountRoundScoring(container, chinchonDef);
}

// CURATED COMMENTARY TEMPLATE BANK (Phase 10F.2)
// Base draft generated offline with local Ollama (qwen3:1.7b), then all 127 candidates
// were individually reviewed and editorially rewritten/curated for cricket accuracy,
// strict grounding, and concise natural style.
// Provenance: llm-generated-and-edited (never misrepresented as unedited LLM output).
import type { CommentaryTemplateBank } from './templateBank';

export const GENERATED_TEMPLATE_BANK: CommentaryTemplateBank = {
  schemaVersion: 1,
  version: '2.0.0',
  model: 'qwen3:1.7b',
  generationMethod: 'llm-generated-and-edited',
  generatedAt: '2026-12-27T08:55:00.000Z',
  editorialNote:
    'All 127 offline Ollama qwen3:1.7b candidates were reviewed individually; defective candidates were rejected and remaining entries were editorially rewritten into concise, accurate cricket lines.',
  templates: {
    dot: [
      '{bowler} to {striker}. No run.',
      'Dot ball. {striker} plays {bowler} with no run taken.',
      'Nothing off that ball from {bowler} to {striker}.',
      'No run. {bowler} keeps {striker} quiet.',
      '{bowler} bowls to {striker}, and no run comes from it.',
      'Well bowled by {bowler}; {striker} cannot get off the ball.',
    ],
    single: [
      '{striker} picks up a single off {bowler}.',
      'One run taken. {striker} rotates strike against {bowler}.',
      '{bowler} to {striker}. Single added.',
      'A quick single for {striker} off {bowler}.',
      '{striker} nudges a single from {bowler}.',
      'Just one run off {bowler} for {striker}.',
    ],
    double: [
      '{striker} collects two runs off {bowler}.',
      'Two runs taken by {striker} against {bowler}.',
      '{bowler} to {striker}. Good running for two runs.',
      '{striker} adds two runs to the total off {bowler}.',
      'A pair of runs for {striker} off {bowler}.',
    ],
    triple: [
      '{striker} collects three runs off {bowler}.',
      'Three runs taken by {striker} against {bowler}.',
      '{bowler} to {striker}. Well-run three.',
      '{striker} adds three runs off {bowler}.',
    ],
    four: [
      'FOUR! {striker} adds four runs to the total off {bowler}.',
      'Four runs for {striker} off {bowler}.',
      '{bowler} to {striker}. Four runs scored.',
      'Big gain for {striker} — four runs off {bowler}.',
      'Four runs collected by {striker} against {bowler}.',
    ],
    six: [
      'SIX! {striker} collects six off {bowler}.',
      'Six runs! {striker} clears it off {bowler}.',
      'Maximum! {striker} adds six runs against {bowler}.',
      'Six off {bowler} for {striker}.',
      '{bowler} to {striker}. Launched for six runs.',
    ],
    wide: [
      'Wide from {bowler}. Extras added: {extras}.',
      'Called wide against {bowler}. Extras: {extras}.',
      '{bowler} bowls a wide. Runs added: {extras}.',
      'Wide ball by {bowler}. Extras conceded: {extras}.',
    ],
    no_ball: [
      'No-ball from {bowler}. Extras added: {extras}.',
      'Called no-ball against {bowler}. Total added: {totalRuns}.',
      '{bowler} delivers a no-ball. Extras: {extras}.',
      'No-ball bowled by {bowler}. Extra runs: {extras}.',
    ],
    no_ball_runs: [
      'No-ball from {bowler}. {striker} adds {runs} off the bat; total added: {totalRuns}.',
      'Called no-ball against {bowler}. {striker} takes {runs} off the bat ({totalRuns} total).',
      'No-ball! {striker} scores {runs} off {bowler}, with {extras} extra added.',
      '{bowler} oversteps. {striker} gets {runs} runs; total on the delivery: {totalRuns}.',
    ],
    bye: [
      'Bye conceded by {bowlingTeam}. Extras added: {extras}.',
      'Taken as a bye. Extras added to {battingTeam}: {extras}.',
      'Bye signaled. Extra runs: {extras}.',
      'Extras conceded via bye: {extras}.',
    ],
    leg_bye: [
      'Leg-bye conceded by {bowlingTeam}. Extras added: {extras}.',
      'Taken as a leg-bye. Extras added to {battingTeam}: {extras}.',
      'Leg-bye signaled. Extra runs: {extras}.',
      'Extras conceded via leg-bye: {extras}.',
    ],
    wicket_bowled: [
      'OUT! {bowler} bowls {dismissed}.',
      'BOWLED! {dismissed} departs off {bowler}.',
      'WICKET! {dismissed} is bowled by {bowler}.',
      '{bowler} hits the mark and bowls {dismissed}.',
    ],
    wicket_caught: [
      'OUT! {dismissed} is caught off {bowler}.',
      'WICKET! {dismissed} falls caught off the bowling of {bowler}.',
      'CAUGHT! {dismissed} has to go off {bowler}.',
      '{dismissed} is dismissed caught off {bowler}.',
    ],
    wicket_lbw: [
      'OUT! {dismissed} is trapped LBW by {bowler}.',
      'WICKET! LBW against {dismissed} off {bowler}.',
      '{dismissed} is dismissed LBW off the bowling of {bowler}.',
      'LBW! {bowler} gets {dismissed}.',
    ],
    wicket_run_out: [
      'OUT! {dismissed} is run out.',
      'WICKET! {dismissed} is dismissed run out.',
      'RUN OUT! {dismissed} has to depart.',
      '{dismissed} is run out on this delivery.',
    ],
    wicket_stumped: [
      'OUT! {dismissed} is stumped off {bowler}.',
      'WICKET! {dismissed} is dismissed stumped off the bowling of {bowler}.',
      'STUMPED! {dismissed} goes off {bowler}.',
    ],
    wicket_hit_wicket: [
      'OUT! {dismissed} is dismissed hit wicket off {bowler}.',
      'WICKET! Hit wicket ends {dismissed}\'s stay off {bowler}.',
      '{dismissed} is out hit wicket off {bowler}.',
    ],
    wicket_generic: [
      'OUT! {dismissed} is dismissed ({wicketType}) off {bowler}.',
      'WICKET! {dismissed} departs ({wicketType}).',
    ],
    over_end_suffix: [
      'End of over {completedOver}.',
      'That completes over {completedOver}.',
      'Over {completedOver} is complete.',
    ],
    innings_end_suffix: [
      'End of innings. {battingTeam}: {score}.',
      'That wraps up the innings for {battingTeam} on {score}.',
      'Innings complete: {battingTeam} finish on {score}.',
    ],
    match_end_suffix: [
      'Match complete. {battingTeam}: {score}.',
      'That concludes the match with {battingTeam} on {score}.',
    ],
  },
};

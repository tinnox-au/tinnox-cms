// The Viewer's wording rules now live in packages/domain/src/viewer-wording.ts, so that the
// portal's component cases can share them with the Viewer walk (adoption plan step 44a: the
// portal cannot import scripts/lib). This file keeps the path the walk and its tests name.
export {
  CONTROL_WORDS,
  INSTRUCTION_WORDS,
  controlWord,
  instructionWord,
  instructionsIn,
  judgeViewerStep,
  sentencesOf,
  type AllowedControl,
  type AllowedWording,
  type PageControl,
  type ViewerRules,
  type WordingHit,
} from '@tinnox/domain';

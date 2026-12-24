export { type ClipName, Figure, setWeight } from "./characters/figure";
export { modelInUse } from "./characters/surfaces";
export {
  type HandPose,
  HandModel,
  type Hold,
  knob,
  knobApproach,
  rim,
  rimApproach,
  type Side,
} from "./characters/grip";
export { Bodywork, drawBlueprint, type Layer, type Stuff } from "./vehicles/bodywork";
export { repairPlayerCar, HitLog, inCarFrame, onRepairPlayerCar } from "./vehicles/damage";
export { HURT_FRAGMENT, HURT_VERTEX, NOISE } from "./vehicles/damage-shader";
export { wheelFit } from "./vehicles/wheel-fit";
export { lightBlueprint, MAX_WRECKS, type Wreck, Wreckage, type Wreckable } from "./vehicles/wrecks";

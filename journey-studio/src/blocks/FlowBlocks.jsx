import { StartBlock } from "./StartBlock.jsx";
import { HttpRequestBlock } from "./HttpRequestBlock.jsx";
import { EvaluateBlock } from "./EvaluateBlock.jsx";
import { DisplayBlock } from "./DisplayBlock.jsx";
import { ConditionBlock } from "./ConditionBlock.jsx";
import { VariableBlock } from "./VariableBlock.jsx";
import { DelayBlock, LogBlock, AnnotationBlock } from "./UtilityBlocks.jsx";

export {
  StartBlock,
  HttpRequestBlock,
  EvaluateBlock,
  DisplayBlock,
  ConditionBlock,
  VariableBlock,
  DelayBlock,
  LogBlock,
  AnnotationBlock,
};

export const FLOW_NODE_TYPES = {
  start: StartBlock,
  httpRequest: HttpRequestBlock,
  evaluate: EvaluateBlock,
  display: DisplayBlock,
  condition: ConditionBlock,
  variable: VariableBlock,
  delay: DelayBlock,
  log: LogBlock,
  annotation: AnnotationBlock,
};

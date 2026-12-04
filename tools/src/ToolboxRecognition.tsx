import { useState } from "react";
import { Recognition } from "../ProblemManager/src/recognition";
import { useRecognitionMenu } from "./useRecognitionMenu";

export default function ToolboxRecognition() {
  const [request, setRequest] = useState(0);
  useRecognitionMenu(() => setRequest(value => value + 1));
  return request ? <Recognition backend="drawing" focusRequest={request} close={() => setRequest(0)} /> : null;
}

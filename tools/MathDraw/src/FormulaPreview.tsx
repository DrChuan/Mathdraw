import katex from "katex";
import { memo } from "react";
import Markdown from "../../src/Markdown";
export const FormulaPreview = memo(function FormulaPreview({source,display=false}: {source:string;display?:boolean}) {
  return <div className="expression-preview"><Markdown compact text={display?`$$\n${source}\n$$`:`$${source}$`} /></div>;
});

export const InlineFormula = memo(function InlineFormula({source}: {source:string}) {
  return <span className="expression-inline-formula" dangerouslySetInnerHTML={{__html:katex.renderToString(source,{throwOnError:false})}} />;
});

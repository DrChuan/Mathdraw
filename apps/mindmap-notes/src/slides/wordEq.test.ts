import {it,expect} from 'vitest';
import katex from 'katex';
import {wordEqToLatex} from './wordEq';
import {symbolUnicode} from './symbolEncoding';
it('restores fractions and indexed square roots from Word EQ fields',()=>{expect(wordEqToLatex(String.raw` EQ \f(1,n)`)).toBe(String.raw`\dfrac{1}{n}`);expect(wordEqToLatex(String.raw`eq \r(3,x+1)`)).toBe(String.raw`\sqrt[3]{x+1}`);});
it('retains set delimiters, multi-row conditions and nested fields',()=>{const tex=wordEqToLatex(String.raw`eq \b\lc\{\rc\}(\a\vs4\al\co1(x\b\lc\|\rc\ (\a\vs4\al\co1(\b\lc\{\rc\ (\a\vs4\al\co1(2x＋4＞0，,x＋3＜0))))))`);expect(tex).toContain(String.raw`\left\{`);expect(tex).toContain(String.raw`\begin{gathered}`);expect(tex).toContain('2x+4>0');expect(()=>katex.renderToString(tex,{throwOnError:true})).not.toThrow();});
it('keeps superscripts/subscripts carried by Word runs and rejects unknown switches',()=>{const tex=wordEqToLatex(String.raw`eq \f(a_{j},a_{i})`);expect(tex).toBe(String.raw`\dfrac{a_{j}}{a_{i}}`);expect(()=>wordEqToLatex(String.raw`eq \unknown(x)`)).toThrow('暂不支持');expect(()=>wordEqToLatex(String.raw`eq \f(1,n`)).toThrow();});
it('decodes Symbol private-use brace assembly to real Unicode glyphs',()=>{expect(symbolUnicode('\uf0ec\uf0ed\uf0ee\uf0ef')).toBe('⎧⎨⎩⎪');expect(symbolUnicode('\uf028x\uf029')).toBe('(x)');expect(symbolUnicode('∈∩∪x²')).toBe('∈∩∪x²');});

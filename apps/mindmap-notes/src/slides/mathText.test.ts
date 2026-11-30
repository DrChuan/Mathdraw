import {it,expect} from 'vitest';
import katex from 'katex';
import {normalizeMath} from './mathText';
import {tableRowSizes,resizedTableLayout,type TableLayout} from './tableLayout';
it('normalizes Office minus and fullwidth operators before KaTeX',()=>{const tex=normalizeMath('−3x^{2}＋5x－4＞0，x≠1');expect(tex).toContain('-3x^{2}+5x-4>0');expect(tex).toContain('\\ne ');expect(()=>katex.renderToString(tex,{throwOnError:true})).not.toThrow();});
it('uses display fractions, including nested imported fractions',()=>{expect(normalizeMath(String.raw`\frac{a}{\tfrac{b}{c}}+\dfrac{1}{2}`)).toBe(String.raw`\dfrac{a}{\dfrac{b}{c}}+\dfrac{1}{2}`);});
it('keeps declared row heights and shares automatic rows by measured content',()=>{expect(tableRowSizes(210,[0,0,60],[50,100,70])).toEqual([50,100,60]);expect(tableRowSizes(100,[80,80],[1,1])).toEqual([50,50]);});

it('keeps imported table dimensions consistent when rows and columns change',()=>{const cell={rowSpan:2,colSpan:2,hidden:false,padding:[0,1,0,1] as [number,number,number,number],verticalAlign:'center' as const,fill:'transparent'};const layout:TableLayout={columns:[40,60],rows:[30,70],cells:[[cell,{...cell,hidden:true}],[{...cell,hidden:true},{...cell,hidden:true}]]};const smaller=resizedTableLayout(layout,[['']]);expect(smaller.cells[0][0].colSpan).toBe(1);expect(smaller.cells[0][0].rowSpan).toBe(1);const larger=resizedTableLayout(layout,[['','',''],['','',''],['','','']]);expect(larger.columns).toHaveLength(3);expect(larger.cells[2][2].hidden).toBe(false);expect(layout.columns).toEqual([40,60]);});

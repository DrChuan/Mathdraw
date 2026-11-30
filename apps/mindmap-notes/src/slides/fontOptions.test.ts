import {it,expect} from 'vitest';
import {fontOptions,filterFonts} from './fontOptions';
it('lists installed fonts and only offers common aliases with an installed face',()=>{const fonts=fontOptions(['Songti SC','Kaiti SC','Arial','Example Font']);expect(fonts.map(f=>f.name)).toEqual(expect.arrayContaining(['宋体','楷体','Arial','Example Font']));expect(fonts.some(f=>f.name==='Calibri'||f.name==='黑体')).toBe(false);});
it('shows the full list for an empty search and matches aliases by the installed name',()=>{const fonts=fontOptions(['Songti SC','Times New Roman','Arial']);expect(filterFonts(fonts,'')).toEqual(fonts);expect(filterFonts(fonts,'songti').map(f=>f.name)).toEqual(['宋体']);expect(filterFonts(fonts,'new roman').map(f=>f.name)).toEqual(['Times New Roman']);expect(filterFonts(fonts,'not installed')).toEqual([]);});
it('deduplicates families and omits internal renderer fonts',()=>{const fonts=fontOptions(['Arial','arial','.System Font','KaTeX_Main','Example Font']);expect(fonts.filter(f=>f.family.toLowerCase()==='arial')).toHaveLength(1);expect(fonts.some(f=>f.family.startsWith('.')||f.family.startsWith('KaTeX_'))).toBe(false);});

it('does not repeat a common font when both localized and Latin family names exist',()=>{const fonts=fontOptions(['SimSun','宋体','Songti SC']);expect(fonts.filter(f=>f.name==='宋体')).toHaveLength(1);});

import {it,expect} from 'vitest';
import {item} from './model';
import {pastedItems} from './clipboard';
it('preserves exact coordinates and formatting across slides',()=>{const original={...item('text'),x:123.75,y:84.125,fontSize:44,html:'中文 $x^2$',fontFamily:'宋体'};const [copy]=pastedItems([original],'first','second');expect(copy).toMatchObject({...original,id:copy.id});expect(copy.id).not.toBe(original.id);});
it('offsets same-page copies and duplicates only',()=>{const original=item('shape');expect(pastedItems([original],'a','a')[0].x).toBe(original.x+24);expect(pastedItems([original],'a','b',true)[0].y).toBe(original.y+24);});
it('copies a group independently and retains relative object positions',()=>{const a={...item('shape'),group:'old',x:100},b={...item('shape'),group:'old',x:350};const copies=pastedItems([a,b],'a','b');expect(copies[0].group).not.toBe('old');expect(copies[1].group).toBe(copies[0].group);expect(copies[1].x-copies[0].x).toBe(250);copies[0].x=999;expect(a.x).toBe(100);});

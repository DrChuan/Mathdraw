import {it,expect} from 'vitest';
import {item,type Item} from './model';
import {migrateOfficeItem} from './officeMode';
it('recovers editable source from legacy imports and drops their stretched preview',()=>{const i:Item={...item('text'),html:'$x^2$',visual:'old',office:{kind:'word' as const,source:'data',preview:'old',equations:1,issues:[]}};migrateOfficeItem(i);expect(i.office!.mode).toBe('editable');expect(i.visual).toBeUndefined();expect(i.office!.preview).toBeUndefined();expect(i.html).toBe('$x^2$');});
it('keeps corrected previews only when explicitly selected',()=>{const i:Item={...item('text'),office:{kind:'word' as const,source:'data',previewVersion:2 as const,mode:'preview' as const,preview:'corrected',equations:1,issues:[]}};migrateOfficeItem(i);expect(i.visual).toBe('corrected');});
it('does not discard a frozen export snapshot of editable Office text',()=>{const i:Item={...item('text'),visual:'frozen-render',office:{kind:'word' as const,source:'data',previewVersion:2 as const,mode:'editable' as const,preview:'reference',equations:1,issues:[]}};migrateOfficeItem(i);expect(i.visual).toBe('frozen-render');});

import type {Item} from './model';
/** Old imports used a stretched bitmap as the primary view. Recover their
 * editable source by default; only an explicit, corrected preview is read-only. */
export function migrateOfficeItem(item:Item){
 if(!item.office)return;
 if(!item.office.mode)item.office.mode=item.office.issues.length?'preview':'editable';
 if(item.office.previewVersion!==2){delete item.visual;delete item.office.preview;item.office.previewVersion=2;item.office.mode='editable';}
 if(item.office.mode==='editable'&&item.visual===item.office.preview)delete item.visual;
 else if(item.office.mode==='preview')item.visual=item.office.preview;
}

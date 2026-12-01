import {it,expect} from 'vitest';
import {item} from './model';
import {snapMove} from './snapping';
it('snaps a box center to the slide center and exposes both guides',()=>{const i={...item('text'),x:100,y:100,w:200,h:100};const r=snapMove([i],[i.id],1280,720,437,208,6);expect(r.dx).toBe(440);expect(r.dy).toBe(210);expect(r.guides).toEqual([{axis:'x',position:640},{axis:'y',position:360}]);});
it('aligns object edges and does not snap outside the threshold',()=>{const a={...item('text'),x:100,y:100,w:100,h:100},b={...item('text'),x:400,y:300,w:100,h:100};expect(snapMove([a,b],[a.id],1280,720,197,0,6).dx).toBe(200);expect(snapMove([a,b],[a.id],1280,720,180,0,6).dx).toBe(180);});
it('moves a multi-selection as one bounding box without aligning to itself',()=>{const a={...item('text'),x:100,y:100,w:100,h:100},b={...item('text'),x:250,y:100,w:100,h:100};const r=snapMove([a,b],[a.id,b.id],1280,720,412,208,6);expect(r.dx).toBe(415);expect(r.guides.find(g=>g.axis==='x')?.position).toBe(640);});
it('handles empty selections without guides',()=>{expect(snapMove([],[],1280,720,15,25,6)).toEqual({dx:15,dy:25,guides:[]});});

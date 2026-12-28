"""The user's edited .blend back to a glb for vrm.py: blender -b --factory-startup edited.blend -P from_blend.py -- original.blend out.glb
Everything they changed stays, only the chest pushed forward goes back."""
import bpy,sys
orig,out=sys.argv[sys.argv.index("--")+1:]
mine={o.name:o for o in bpy.data.objects if o.type=="MESH"}
with bpy.data.libraries.load(orig) as (a,b): b.objects=[n for n in a.objects if n in mine]
was=dict(zip([n for n in mine],[None]*len(mine)))
for o in b.objects: was[o.name.rsplit(".",1)[0] if o.name not in mine and o.name.rsplit(".",1)[0] in mine else o.name]=o
n=0
for k,o in mine.items():
    w=was[k]; assert w and w is not o and len(w.data.vertices)==len(o.data.vertices),k
    for v,q in zip(o.data.vertices,w.data.vertices):
        p0=w.matrix_basis@q.co if not w.parent else q.co; d=v.co-q.co
        if q.co.y<0 and 1.18<q.co.z<1.5 and d.y<0:
            dy=d.y*(min(1,max(0,(1.43-q.co.z)/.03)) if k=="Tilko" else 1); v.co.y-=dy; n+=1  # her straps stay as the user made them
            if o.data.shape_keys:
                for s in o.data.shape_keys.key_blocks: s.data[v.index].co.y-=dy
print("GOT vraceno bodu",n,"meritko",{tuple(round(x,3) for x in o.matrix_world.to_scale()) for o in mine.values()},"posun",{tuple(round(x,3) for x in o.matrix_world.translation) for o in mine.values()})
for o in was.values(): bpy.data.objects.remove(o)
bpy.ops.object.select_all(action="DESELECT")
for o in bpy.data.objects:
    if o.type in("MESH","ARMATURE") and o.name in bpy.context.view_layer.objects and (o.type=="ARMATURE" or o.name in mine): o.select_set(True)
for o in mine.values():
    c=o.data.color_attributes
    if c: c.active_color=c[0]
bpy.ops.export_scene.gltf(export_vertex_color="ACTIVE",filepath=out,export_format="GLB",use_selection=True,export_yup=True,export_skins=True,export_morph=True,export_animations=False,export_morph_normal=False,export_all_influences=False)

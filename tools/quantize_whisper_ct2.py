"""Experimental streaming quantizer for CT2 Whisper binary v6/revision 3.
Requires ctranslate2==4.9.5 and NumPy. Uses CT2 private specification APIs.
Run in a separate environment and validate inference before deployment.
"""
import mmap,struct,sys,shutil
from pathlib import Path
import numpy as np
from ctranslate2.specs import model_spec,whisper_spec

if len(sys.argv) != 3:
 raise SystemExit("Usage: quantize_whisper_ct2.py SOURCE_DIR EMPTY_TARGET_DIR")
source,target=map(Path,sys.argv[1:3])
if source.resolve() == target.resolve() or (target.exists() and any(target.iterdir())):
 raise SystemExit("Target must be a separate empty directory")
f=open(source/'model.bin','rb')
mm=mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ)
pos=0
def unpack(fmt):
 global pos
 v=struct.unpack_from('<'+fmt,mm,pos)[0];pos+=struct.calcsize('<'+fmt);return v
def string():
 global pos
 n=unpack('H');v=mm[pos:pos+n-1].decode();pos+=n;return v
version=unpack('I');name=string();revision=unpack('I');count=unpack('I')
assert version==6 and name=='WhisperSpec' and revision==3
variables={}
types=['float32','int8','int16','int32','float16',None]
for _ in range(count):
 key=string();shape=tuple(unpack('I') for _ in range(unpack('B')))
 dtype=types[unpack('B')]; size=unpack('I')
 if dtype is None: raise ValueError('bfloat16')
 variables[key]=np.ndarray(shape,dtype=dtype,buffer=mm,offset=pos)
 pos+=size
aliases={string():string() for _ in range(unpack('I'))}
print('variables',len(variables),'aliases',len(aliases),flush=True)
print([(k,int(v)) for k,v in variables.items() if k.endswith('/num_heads')][:4],flush=True)
import re
ne=len({re.match(r'encoder/layer_(\d+)/',k).group(1) for k in variables if re.match(r'encoder/layer_(\d+)/',k)})
nd=len({re.match(r'decoder/layer_(\d+)/',k).group(1) for k in variables if re.match(r'decoder/layer_(\d+)/',k)})
print('layers',ne,nd,flush=True)
spec=whisper_spec.WhisperSpec(ne,int(variables['encoder/num_heads']),nd,int(variables['decoder/num_heads']))
for key,value in variables.items():
 parent,attr=key.rsplit('/',1) if '/' in key else ('',key)
 layer=model_spec.index_spec(spec,parent)
 if not hasattr(layer,attr): raise ValueError('unknown '+key)
 setattr(layer,attr,model_spec.NumpyVariable(value))
for key,value in aliases.items():
 parent,attr=key.rsplit('/',1) if '/' in key else ('',key)
 setattr(model_spec.index_spec(spec,parent),attr,value)
print('quantizing',flush=True)
spec._quantize('int8_float32')
target.mkdir(exist_ok=True,parents=True)
spec._serialize(str(target/'model.bin'))
for file in ['config.json','tokenizer.json','vocabulary.json','preprocessor_config.json']:
 shutil.copyfile(source/file,target/file)
print('done', (target/'model.bin').stat().st_size,flush=True)

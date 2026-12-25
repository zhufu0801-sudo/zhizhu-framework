export const knowledgePackage=()=>({
  format:'zhizhu-knowledge-v1',
  documents:[
    {id:'supply',name:'虚构供应关系',text:'星海公司供应青禾零件。',access:'all'},
    {id:'production',name:'虚构生产位置',text:'青禾零件由东桥工厂生产。',access:'all'},
    {id:'terms',name:'虚构库存口径',text:'可用库存也称可发数，是在库数量减去已预留数量，不包含在途货物。',access:'all'},
    {id:'private',name:'虚构内部关系',text:'东桥工厂属于内部集团。',access:'admin'},
  ],
  structure:{
    ontology:{
      types:[{id:'company',label:'公司'},{id:'part',label:'零件'},{id:'factory',label:'工厂'}],
      relations:[{id:'supplies',label:'供应',fromType:'company',toType:'part'},{id:'made',label:'生产于',fromType:'part',toType:'factory'},{id:'belongs',label:'属于',fromType:'factory',toType:'company'}],
      concepts:[{id:'available',label:'可用库存',aliases:['可发数'],definition:'在库数量减去已预留数量，不包含在途货物。',evidence:[{document:'terms',quote:'可用库存也称可发数，是在库数量减去已预留数量，不包含在途货物。'}]}],
    },
    graph:{
      entities:[{id:'star',label:'星海公司',type:'company'},{id:'leaf',label:'青禾零件',type:'part'},{id:'bridge',label:'东桥工厂',type:'factory'},{id:'group',label:'内部集团',type:'company'}],
      relations:[
        {id:'s1',from:'star',to:'leaf',type:'supplies',statement:'星海公司供应青禾零件',evidence:[{document:'supply',quote:'星海公司供应青禾零件。'}]},
        {id:'s2',from:'leaf',to:'bridge',type:'made',statement:'青禾零件由东桥工厂生产',evidence:[{document:'production',quote:'青禾零件由东桥工厂生产。'}]},
        {id:'s3',from:'bridge',to:'group',type:'belongs',statement:'东桥工厂属于内部集团',evidence:[{document:'private',quote:'东桥工厂属于内部集团。'}]},
      ],
    },
  },
  wiki:[{title:'虚构库存说明',body:'可用库存不包含在途货物 [1]。',sources:['terms']}],
});

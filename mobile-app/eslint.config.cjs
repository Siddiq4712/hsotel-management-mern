module.exports=[{
  files:['src/**/*.js'],
  languageOptions:{parserOptions:{ecmaFeatures:{jsx:true}},globals:Object.fromEntries(
    'console process require module exports fetch AbortController FormData URL window setTimeout clearTimeout setInterval clearInterval requestAnimationFrame cancelAnimationFrame __DEV__ global alert document Blob navigator'.split(' ').map(k=>[k,'readonly'])
  )},
  rules:{'no-undef':'error','no-dupe-keys':'error'},
},{
  files:['src/components/**/*.js','src/screens/**/*.js'],
  ignores:['src/components/common/Touchable.js'],
  rules:{
    'no-restricted-imports':['error',{paths:[{name:'react-native',importNames:['TouchableOpacity','TouchableHighlight','Alert'],message:'Use the shared Touchable or AppAlert.'}]}],
    'no-restricted-syntax':['error',{selector:'Literal[value=/^#[0-9a-fA-F]{6,8}$/]',message:'Use theme colors.'}],
  },
}];
